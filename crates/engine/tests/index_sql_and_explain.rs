use rustdb_engine::{
    DemoRole, Engine, ErrorKind, MemoryStore, NativeFileStore, QueryResult, Value,
};
use tempfile::tempdir;

#[test]
fn pk_index_matches_full_scan_across_mutations_and_disk_reopen() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("pk_index.rdb");

    {
        let store = NativeFileStore::create(&db_path).unwrap();
        let mut engine = Engine::open(store).unwrap();
        engine
            .execute("CREATE TABLE items (id INTEGER PRIMARY KEY, category TEXT NOT NULL, score INTEGER);")
            .unwrap();

        for i in 1..=250_i64 {
            let cat = if i % 2 == 0 { "even" } else { "odd" };
            let score = if i % 10 == 0 {
                "NULL".to_string()
            } else {
                (i * 3).to_string()
            };
            engine
                .execute(&format!(
                    "INSERT INTO items VALUES ({i}, '{cat}', {score});"
                ))
                .unwrap();
        }

        // Exact PK lookup uses O(1) in-memory PK hash index (rows_scanned == 1 out of 250)
        let res = engine
            .execute("SELECT id, category, score FROM items WHERE id = 177;")
            .unwrap();
        match res {
            QueryResult::Select {
                rows, rows_scanned, ..
            } => {
                assert_eq!(rows_scanned, 1);
                assert_eq!(
                    rows,
                    vec![vec![
                        Value::Integer(177),
                        Value::Text("odd".to_string()),
                        Value::Integer(531)
                    ]]
                );
            }
            _ => panic!("expected SELECT"),
        }

        // Missing PK probes 0 rows in O(1)
        let missing = engine
            .execute("SELECT id FROM items WHERE id = 9999;")
            .unwrap();
        match missing {
            QueryResult::Select {
                rows, rows_scanned, ..
            } => {
                assert_eq!(rows_scanned, 0);
                assert!(rows.is_empty());
            }
            _ => panic!("expected SELECT"),
        }

        // Update PK value and verify index stays consistent (old key gone, new key found)
        engine
            .execute("UPDATE items SET id = 9001, category = 'migrated' WHERE id = 177;")
            .unwrap();
        let old_res = engine
            .execute("SELECT id FROM items WHERE id = 177;")
            .unwrap();
        if let QueryResult::Select { rows, .. } = old_res {
            assert!(rows.is_empty());
        }
        let new_res = engine
            .execute("SELECT id, category FROM items WHERE id = 9001;")
            .unwrap();
        if let QueryResult::Select {
            rows, rows_scanned, ..
        } = new_res
        {
            assert_eq!(rows_scanned, 1);
            assert_eq!(
                rows,
                vec![vec![
                    Value::Integer(9001),
                    Value::Text("migrated".to_string())
                ]]
            );
        }

        // Delete row and confirm index removes it
        engine
            .execute("DELETE FROM items WHERE id = 9001;")
            .unwrap();
        let after_del = engine
            .execute("SELECT id FROM items WHERE id = 9001;")
            .unwrap();
        if let QueryResult::Select {
            rows, rows_scanned, ..
        } = after_del
        {
            assert_eq!(rows_scanned, 0);
            assert!(rows.is_empty());
        }
    }

    // Reopen fresh NativeFileStore and verify PK index rebuilt cleanly on load
    let store = NativeFileStore::open(&db_path).unwrap();
    let mut reopened = Engine::open(store).unwrap();
    let res = reopened
        .execute("SELECT id, category FROM items WHERE id = 200;")
        .unwrap();
    match res {
        QueryResult::Select {
            rows, rows_scanned, ..
        } => {
            assert_eq!(rows_scanned, 1);
            assert_eq!(
                rows,
                vec![vec![Value::Integer(200), Value::Text("even".to_string())]]
            );
        }
        _ => panic!("expected SELECT"),
    }
}

#[test]
fn compound_where_precedence_three_valued_nulls_and_depth_limit() {
    let mut engine = Engine::open(MemoryStore::new_empty()).unwrap();
    engine
        .execute("CREATE TABLE metrics (id INTEGER PRIMARY KEY, label TEXT NOT NULL, val INTEGER, active BOOLEAN);")
        .unwrap();
    for sql in [
        "INSERT INTO metrics VALUES (1, 'alpha', 10, TRUE);",
        "INSERT INTO metrics VALUES (2, 'beta', 20, FALSE);",
        "INSERT INTO metrics VALUES (3, 'gamma', NULL, TRUE);",
        "INSERT INTO metrics VALUES (4, 'delta', 30, TRUE);",
        "INSERT INTO metrics VALUES (5, 'epsilon', 10, FALSE);",
    ] {
        engine.execute(sql).unwrap();
    }

    // Precedence: AND binds tighter than OR -> id = 1 OR (val = 10 AND active = FALSE) => rows 1 and 5
    let prec = engine
        .execute(
            "SELECT id FROM metrics WHERE id = 1 OR val = 10 AND active = FALSE ORDER BY id ASC;",
        )
        .unwrap();
    if let QueryResult::Select { rows, .. } = prec {
        assert_eq!(rows, vec![vec![Value::Integer(1)], vec![Value::Integer(5)]]);
    } else {
        panic!("expected SELECT");
    }

    // Parentheses override precedence: (id = 1 OR id = 2) AND active = TRUE => row 1 only
    let paren = engine
        .execute("SELECT id FROM metrics WHERE (id = 1 OR id = 2) AND active = TRUE;")
        .unwrap();
    if let QueryResult::Select { rows, .. } = paren {
        assert_eq!(rows, vec![vec![Value::Integer(1)]]);
    } else {
        panic!("expected SELECT");
    }

    // Three-valued logic with NOT and NULL: NOT (val = 10) must NOT match row 3 where val IS NULL!
    let tri = engine
        .execute("SELECT id FROM metrics WHERE NOT (val = 10) ORDER BY id ASC;")
        .unwrap();
    if let QueryResult::Select { rows, .. } = tri {
        assert_eq!(rows, vec![vec![Value::Integer(2)], vec![Value::Integer(4)]]);
    } else {
        panic!("expected SELECT");
    }

    // Explicit IS NULL combined with AND matches row 3
    let is_null = engine
        .execute("SELECT id FROM metrics WHERE val IS NULL AND active = TRUE;")
        .unwrap();
    if let QueryResult::Select { rows, .. } = is_null {
        assert_eq!(rows, vec![vec![Value::Integer(3)]]);
    } else {
        panic!("expected SELECT");
    }

    // PK index + residual AND filter probes 1 row and checks residual predicate
    let pk_and = engine
        .execute("SELECT id FROM metrics WHERE id = 2 AND active = TRUE;")
        .unwrap();
    if let QueryResult::Select {
        rows, rows_scanned, ..
    } = pk_and
    {
        assert_eq!(rows_scanned, 1);
        assert!(rows.is_empty());
    } else {
        panic!("expected SELECT");
    }

    // Malicious deep nesting hits MAX_PREDICATE_DEPTH cleanly without stack overflow
    let deep = format!(
        "SELECT id FROM metrics WHERE {}id = 1{};",
        "(".repeat(40),
        ")".repeat(40)
    );
    assert_eq!(
        engine.execute(&deep).unwrap_err().kind,
        ErrorKind::LimitExceeded
    );
}

#[test]
fn order_by_nulls_last_limit_offset_and_explain_plan() {
    let mut engine = Engine::open(MemoryStore::new_empty()).unwrap();
    engine
        .execute("CREATE TABLE scores (id INTEGER PRIMARY KEY, grp TEXT NOT NULL, pts INTEGER);")
        .unwrap();
    for sql in [
        "INSERT INTO scores VALUES (1, 'b', 50);",
        "INSERT INTO scores VALUES (2, 'a', NULL);",
        "INSERT INTO scores VALUES (3, 'a', 90);",
        "INSERT INTO scores VALUES (4, 'b', 90);",
        "INSERT INTO scores VALUES (5, 'a', 40);",
    ] {
        engine.execute(sql).unwrap();
    }

    // ORDER BY pts DESC, grp ASC (NULLS LAST) + LIMIT 3 OFFSET 1
    // Full sorted order: (3, a, 90), (4, b, 90), (1, b, 50), (5, a, 40), (2, a, NULL)
    let page = engine
        .execute("SELECT id, pts FROM scores ORDER BY pts DESC, grp ASC LIMIT 3 OFFSET 1;")
        .unwrap();
    if let QueryResult::Select { rows, .. } = page {
        assert_eq!(
            rows,
            vec![
                vec![Value::Integer(4), Value::Integer(90)],
                vec![Value::Integer(1), Value::Integer(50)],
                vec![Value::Integer(5), Value::Integer(40)],
            ]
        );
    } else {
        panic!("expected SELECT");
    }

    // NULLS LAST verified even under ASC sort
    let asc = engine
        .execute("SELECT id FROM scores ORDER BY pts ASC, id ASC;")
        .unwrap();
    if let QueryResult::Select { rows, .. } = asc {
        assert_eq!(
            rows,
            vec![
                vec![Value::Integer(5)],
                vec![Value::Integer(1)],
                vec![Value::Integer(3)],
                vec![Value::Integer(4)],
                vec![Value::Integer(2)],
            ]
        );
    } else {
        panic!("expected SELECT");
    }

    // Negative LIMIT rejected
    assert_eq!(
        engine
            .execute("SELECT id FROM scores LIMIT -1;")
            .unwrap_err()
            .kind,
        ErrorKind::ParseError
    );

    // EXPLAIN reports real PrimaryKeyIndexScan for PK equality (permitted for Viewer role)
    let exp_pk = engine
        .execute_with_role(
            "EXPLAIN SELECT id, grp FROM scores WHERE id = 3;",
            DemoRole::Viewer,
        )
        .unwrap();
    if let QueryResult::Select { rows, .. } = exp_pk {
        let ops: Vec<String> = rows.iter().map(|r| r[1].display_text()).collect();
        assert_eq!(ops, vec!["PrimaryKeyIndexScan", "Project"]);
    } else {
        panic!("expected EXPLAIN result");
    }

    // EXPLAIN reports real SeqScan + Filter + Sort + LimitOffset + Project
    let exp_seq = engine
        .execute(
            "EXPLAIN SELECT id FROM scores WHERE grp = 'a' ORDER BY pts DESC LIMIT 2 OFFSET 1;",
        )
        .unwrap();
    if let QueryResult::Select { rows, .. } = exp_seq {
        let ops: Vec<String> = rows.iter().map(|r| r[1].display_text()).collect();
        assert_eq!(
            ops,
            vec!["SeqScan", "Filter", "Sort", "LimitOffset", "Project"]
        );
    } else {
        panic!("expected EXPLAIN result");
    }

    // EXPLAIN on mutating statement never modifies data
    let exp_del = engine
        .execute("EXPLAIN DELETE FROM scores WHERE id = 1;")
        .unwrap();
    assert!(matches!(exp_del, QueryResult::Select { .. }));
    let still_five = engine.execute("SELECT id FROM scores;").unwrap();
    if let QueryResult::Select { rows, .. } = still_five {
        assert_eq!(rows.len(), 5);
    }
}
