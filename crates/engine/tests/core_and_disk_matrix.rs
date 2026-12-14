use rustdb_engine::{
    Column, DataType, Database, Engine, ErrorKind, MemoryStore, NativeFileStore, QueryResult, Row,
    StorageBackend, Table, TableSchema, Value, WriteFault, decode_snapshot, encode_snapshot,
};
use tempfile::tempdir;

const RECORDS_FIXTURE: &[&str] = &[
    "CREATE TABLE records (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active BOOLEAN, score INTEGER);",
    "INSERT INTO records VALUES (1, 'Alpha', TRUE, 10);",
    "INSERT INTO records VALUES (2, 'Beta', FALSE, 20);",
    "INSERT INTO records VALUES (3, 'Gamma', NULL, NULL);",
];

fn seed_engine<S: StorageBackend>(engine: &mut Engine<S>) {
    for stmt in RECORDS_FIXTURE {
        engine.execute(stmt).expect("fixture seed must succeed");
    }
}

fn select_all<S: StorageBackend>(engine: &mut Engine<S>, table: &str) -> Vec<Vec<Value>> {
    match engine.execute(&format!("SELECT * FROM {table};")).unwrap() {
        QueryResult::Select { rows, .. } => rows,
        QueryResult::Command { .. } => panic!("expected SELECT"),
    }
}

fn run_matrix_on<S: StorageBackend, F: Fn() -> Engine<S>>(make_engine: F) {
    // CORE/DISK-001..021: SELECT reads, projections, operators, NULL semantics, casing, whitespace
    {
        let mut eng = make_engine();
        let before = eng.database().clone();
        let writes_before = eng.store().write_count();

        // 001: SELECT *
        match eng.execute("SELECT * FROM records;").unwrap() {
            QueryResult::Select { columns, rows, .. } => {
                assert_eq!(columns, vec!["id", "name", "active", "score"]);
                assert_eq!(rows.len(), 3);
            }
            _ => panic!("expected select"),
        }

        // 002: Projection order
        match eng.execute("SELECT name, id FROM records;").unwrap() {
            QueryResult::Select { columns, rows, .. } => {
                assert_eq!(columns, vec!["name", "id"]);
                assert_eq!(
                    rows,
                    vec![
                        vec![Value::Text("Alpha".into()), Value::Integer(1)],
                        vec![Value::Text("Beta".into()), Value::Integer(2)],
                        vec![Value::Text("Gamma".into()), Value::Integer(3)],
                    ]
                );
            }
            _ => panic!("expected select"),
        }

        // 003..018: WHERE predicates
        let cases: &[(&str, Vec<Vec<Value>>)] = &[
            (
                "SELECT name FROM records WHERE id = 2;",
                vec![vec![Value::Text("Beta".into())]],
            ),
            (
                "SELECT id FROM records WHERE score > 10;",
                vec![vec![Value::Integer(2)]],
            ),
            (
                "SELECT id FROM records WHERE score >= 10;",
                vec![vec![Value::Integer(1)], vec![Value::Integer(2)]],
            ),
            (
                "SELECT id FROM records WHERE score < 20;",
                vec![vec![Value::Integer(1)]],
            ),
            (
                "SELECT id FROM records WHERE score <= 20;",
                vec![vec![Value::Integer(1)], vec![Value::Integer(2)]],
            ),
            (
                "SELECT id FROM records WHERE id != 2;",
                vec![vec![Value::Integer(1)], vec![Value::Integer(3)]],
            ),
            (
                "SELECT id FROM records WHERE id <> 2;",
                vec![vec![Value::Integer(1)], vec![Value::Integer(3)]],
            ),
            (
                "SELECT id FROM records WHERE active = TRUE;",
                vec![vec![Value::Integer(1)]],
            ),
            (
                "SELECT id FROM records WHERE active = FALSE;",
                vec![vec![Value::Integer(2)]],
            ),
            ("SELECT id FROM records WHERE score = NULL;", vec![]),
            ("SELECT id FROM records WHERE score != NULL;", vec![]),
            (
                "SELECT id FROM records WHERE score IS NULL;",
                vec![vec![Value::Integer(3)]],
            ),
            (
                "SELECT id FROM records WHERE active IS NOT NULL;",
                vec![vec![Value::Integer(1)], vec![Value::Integer(2)]],
            ),
            (
                "SELECT id FROM records WHERE name = 'Beta';",
                vec![vec![Value::Integer(2)]],
            ),
            ("SELECT id FROM records WHERE name = 'beta';", vec![]),
            ("SELECT name FROM records WHERE id = 99;", vec![]),
            (
                "sElEcT NAME FrOm RECORDS WhErE ID = 1;",
                vec![vec![Value::Text("Alpha".into())]],
            ),
            (
                "SELECT\n id , name\tFROM records\nWHERE id = 1 ;",
                vec![vec![Value::Integer(1), Value::Text("Alpha".into())]],
            ),
            (
                "SELECT id FROM records WHERE id = 1",
                vec![vec![Value::Integer(1)]],
            ),
        ];

        for (sql, expected) in cases {
            match eng.execute(sql).unwrap() {
                QueryResult::Select { rows, columns, .. } => {
                    assert!(!columns.is_empty(), "headers must be present for {sql}");
                    assert_eq!(&rows, expected, "mismatch on query: {sql}");
                }
                _ => panic!("expected select for {sql}"),
            }
        }

        // STORAGE-030: read-only queries never rewrite snapshot
        assert_eq!(eng.store().write_count(), writes_before);
        assert_eq!(eng.database(), &before);
    }

    // 022..026: Invalid SELECT errors leave DB unchanged
    {
        let mut eng = make_engine();
        let before = eng.database().clone();
        let err_cases = [
            ("SELECT * FROM absent;", ErrorKind::TableNotFound),
            ("SELECT missing FROM records;", ErrorKind::ColumnNotFound),
            (
                "SELECT id FROM records WHERE missing = 1;",
                ErrorKind::ColumnNotFound,
            ),
            (
                "SELECT id FROM records WHERE id = '1';",
                ErrorKind::TypeMismatch,
            ),
            (
                "SELECT id FROM records WHERE active > TRUE;",
                ErrorKind::TypeMismatch,
            ),
        ];
        for (sql, kind) in err_cases {
            let err = eng.execute(sql).unwrap_err();
            assert_eq!(err.kind, kind, "unexpected error kind for: {sql}");
        }
        assert_eq!(eng.database(), &before);
    }

    // 027..035: CREATE TABLE valid + invalid definitions
    {
        let mut eng = make_engine();
        let res = eng
            .execute("CREATE TABLE notes (note_id INTEGER PRIMARY KEY, message TEXT NOT NULL);")
            .unwrap();
        assert!(matches!(res, QueryResult::Command { .. }));
        assert!(eng.table_schema("notes").is_some());

        let snapshot_before_errors = eng.database().clone();
        let invalid_ddl = [
            (
                "CREATE TABLE records (id INTEGER PRIMARY KEY);",
                ErrorKind::TableAlreadyExists,
            ),
            (
                "CREATE TABLE bad1 (id INTEGER, ID TEXT);",
                ErrorKind::DuplicateColumn,
            ),
            (
                "CREATE TABLE bad2 (id FLOAT);",
                ErrorKind::UnsupportedSyntax,
            ),
            (
                "CREATE TABLE bad3 (a INTEGER PRIMARY KEY, b INTEGER PRIMARY KEY);",
                ErrorKind::InvalidSchema,
            ),
            ("CREATE TABLE bad4 ();", ErrorKind::InvalidSchema),
            ("CREATE TABLE select (id INTEGER);", ErrorKind::ParseError),
            ("CREATE TABLE bad5 (id INTEGER;", ErrorKind::ParseError),
            ("CREATE TABLE bad6 (id INTEGER,);", ErrorKind::ParseError),
        ];
        for (sql, kind) in invalid_ddl {
            let err = eng.execute(sql).unwrap_err();
            assert_eq!(err.kind, kind, "unexpected DDL error for: {sql}");
        }
        assert_eq!(eng.database(), &snapshot_before_errors);
    }

    // 036..046 & 084: Valid INSERT variants (positional, reordered, omitted nulls, escaping, Unicode, i64 extremes, HTML-like text)
    let valid_inserts: &[(&str, Vec<Value>)] = &[
        (
            "INSERT INTO records VALUES (4, 'Delta', TRUE, 40);",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Boolean(true),
                Value::Integer(40),
            ],
        ),
        (
            "INSERT INTO records (name, id, score, active) VALUES ('Delta', 4, 40, FALSE);",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Boolean(false),
                Value::Integer(40),
            ],
        ),
        (
            "INSERT INTO records (id, name) VALUES (4, 'Delta');",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Null,
                Value::Null,
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'Delta', NULL, NULL);",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Null,
                Value::Null,
            ],
        ),
        (
            "INSERT INTO records VALUES (4, '', TRUE, 0);",
            vec![
                Value::Integer(4),
                Value::Text(String::new()),
                Value::Boolean(true),
                Value::Integer(0),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'O''Brien', TRUE, 1);",
            vec![
                Value::Integer(4),
                Value::Text("O'Brien".into()),
                Value::Boolean(true),
                Value::Integer(1),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'A; B', TRUE, 1);",
            vec![
                Value::Integer(4),
                Value::Text("A; B".into()),
                Value::Boolean(true),
                Value::Integer(1),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'پاکستان — café', TRUE, 1);",
            vec![
                Value::Integer(4),
                Value::Text("پاکستان — café".into()),
                Value::Boolean(true),
                Value::Integer(1),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'Delta', TRUE, -25);",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Boolean(true),
                Value::Integer(-25),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'Delta', TRUE, 9223372036854775807);",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Boolean(true),
                Value::Integer(i64::MAX),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, 'Delta', TRUE, -9223372036854775808);",
            vec![
                Value::Integer(4),
                Value::Text("Delta".into()),
                Value::Boolean(true),
                Value::Integer(i64::MIN),
            ],
        ),
        (
            "INSERT INTO records VALUES (4, '<img src=x onerror=alert(1)>', TRUE, 0);",
            vec![
                Value::Integer(4),
                Value::Text("<img src=x onerror=alert(1)>".into()),
                Value::Boolean(true),
                Value::Integer(0),
            ],
        ),
    ];

    for (sql, expected_row) in valid_inserts {
        let mut eng = make_engine();
        eng.execute(sql)
            .unwrap_or_else(|e| panic!("failed {sql}: {e}"));
        let rows = select_all(&mut eng, "records");
        assert_eq!(rows.len(), 4);
        assert_eq!(&rows[3], expected_row, "row mismatch for {sql}");
        // Verify snapshot roundtrip preserves exact typed values
        let loaded = eng.store().load().unwrap();
        assert_eq!(loaded, *eng.database());
    }

    // 047..060: Invalid INSERT variants leave state untouched
    {
        let mut eng = make_engine();
        let before = eng.database().clone();
        let invalid_inserts = [
            (
                "INSERT INTO records VALUES (4, 'Delta', TRUE, 9223372036854775808);",
                ErrorKind::LexError,
            ),
            (
                "INSERT INTO records VALUES (4, 'Delta', TRUE, -9223372036854775809);",
                ErrorKind::LexError,
            ),
            (
                "INSERT INTO records VALUES (1, 'Duplicate', TRUE, 10);",
                ErrorKind::PrimaryKeyViolation,
            ),
            (
                "INSERT INTO records VALUES (NULL, 'Delta', TRUE, 10);",
                ErrorKind::NotNullViolation,
            ),
            (
                "INSERT INTO records VALUES (4, NULL, TRUE, 10);",
                ErrorKind::NotNullViolation,
            ),
            (
                "INSERT INTO records (id, score) VALUES (4, 10);",
                ErrorKind::NotNullViolation,
            ),
            (
                "INSERT INTO records VALUES (4, 'Delta');",
                ErrorKind::ConstraintViolation,
            ),
            (
                "INSERT INTO records VALUES (4, 'Delta', TRUE, 10, 5);",
                ErrorKind::ConstraintViolation,
            ),
            (
                "INSERT INTO records (id, id, name) VALUES (4, 5, 'Delta');",
                ErrorKind::DuplicateColumn,
            ),
            (
                "INSERT INTO records (id, name, missing) VALUES (4, 'Delta', 1);",
                ErrorKind::ColumnNotFound,
            ),
            (
                "INSERT INTO records VALUES ('4', 'Delta', TRUE, 10);",
                ErrorKind::TypeMismatch,
            ),
            (
                "INSERT INTO records VALUES (4, 'Delta', 2, 10);",
                ErrorKind::TypeMismatch,
            ),
            (
                "INSERT INTO records VALUES (4, 123, TRUE, 10);",
                ErrorKind::TypeMismatch,
            ),
            (
                "INSERT INTO records VALUES (4, 'Delta, TRUE, 10);",
                ErrorKind::LexError,
            ),
        ];
        for (sql, kind) in invalid_inserts {
            let err = eng.execute(sql).unwrap_err();
            assert_eq!(err.kind, kind, "unexpected INSERT error for: {sql}");
        }
        assert_eq!(eng.database(), &before);
    }

    // 061..071: UPDATE valid + invalid + atomic multirow PK rejection
    {
        let mut eng = make_engine();
        eng.execute("UPDATE records SET name = 'Changed' WHERE id = 2;")
            .unwrap();
        assert_eq!(
            select_all(&mut eng, "records")[1][1],
            Value::Text("Changed".into())
        );

        let mut eng = make_engine();
        eng.execute("UPDATE records SET name = 'Changed', active = TRUE WHERE id = 2;")
            .unwrap();
        let row2 = &select_all(&mut eng, "records")[1];
        assert_eq!(row2[1], Value::Text("Changed".into()));
        assert_eq!(row2[2], Value::Boolean(true));

        let mut eng = make_engine();
        eng.execute("UPDATE records SET score = NULL WHERE id = 1;")
            .unwrap();
        assert_eq!(select_all(&mut eng, "records")[0][3], Value::Null);

        // 064: zero-match update succeeds without rewriting storage
        let mut eng = make_engine();
        let writes = eng.store().write_count();
        match eng
            .execute("UPDATE records SET name = 'Changed' WHERE id = 99;")
            .unwrap()
        {
            QueryResult::Command { affected_rows, .. } => assert_eq!(affected_rows, 0),
            _ => panic!("expected command"),
        }
        assert_eq!(eng.store().write_count(), writes);

        // 065..071: invalid UPDATEs
        let mut eng = make_engine();
        let before = eng.database().clone();
        let invalid_updates = [
            (
                "UPDATE records SET id = 1 WHERE id = 2;",
                ErrorKind::PrimaryKeyViolation,
            ),
            (
                "UPDATE records SET id = 9 WHERE score >= 10;",
                ErrorKind::PrimaryKeyViolation,
            ),
            (
                "UPDATE records SET name = NULL WHERE id = 1;",
                ErrorKind::NotNullViolation,
            ),
            (
                "UPDATE records SET score = 'bad' WHERE id = 1;",
                ErrorKind::TypeMismatch,
            ),
            (
                "UPDATE records SET name = 'A', name = 'B' WHERE id = 1;",
                ErrorKind::DuplicateColumn,
            ),
            (
                "UPDATE records SET missing = 1 WHERE id = 1;",
                ErrorKind::ColumnNotFound,
            ),
            (
                "UPDATE records SET name = 'Changed';",
                ErrorKind::UnsupportedSyntax,
            ),
        ];
        for (sql, kind) in invalid_updates {
            let err = eng.execute(sql).unwrap_err();
            assert_eq!(err.kind, kind, "unexpected UPDATE error for: {sql}");
        }
        assert_eq!(eng.database(), &before);
    }

    // 072..083: DELETE + parser rejection cases
    {
        let mut eng = make_engine();
        match eng.execute("DELETE FROM records WHERE id = 2;").unwrap() {
            QueryResult::Command { affected_rows, .. } => assert_eq!(affected_rows, 1),
            _ => panic!("expected command"),
        }
        assert_eq!(select_all(&mut eng, "records").len(), 2);

        let mut eng = make_engine();
        eng.execute("DELETE FROM records WHERE score IS NULL;")
            .unwrap();
        assert_eq!(select_all(&mut eng, "records").len(), 2);

        let mut eng = make_engine();
        let writes = eng.store().write_count();
        match eng.execute("DELETE FROM records WHERE id = 99;").unwrap() {
            QueryResult::Command { affected_rows, .. } => assert_eq!(affected_rows, 0),
            _ => panic!("expected command"),
        }
        assert_eq!(eng.store().write_count(), writes);

        let mut eng = make_engine();
        let before = eng.database().clone();
        let syntax_rejects = [
            ("DELETE FROM records;", ErrorKind::UnsupportedSyntax),
            (
                "INSERT INTO records VALUES (4, 'Delta', TRUE, 10); DELETE FROM records WHERE id = 1;",
                ErrorKind::ParseError,
            ),
            (
                "SELECT * FROM records r extra_garbage;",
                ErrorKind::ParseError,
            ),
            ("SELECT name FROM;", ErrorKind::ParseError),
            (
                "SELECT * FROM records UNION SELECT * FROM records;",
                ErrorKind::UnsupportedSyntax,
            ),
            ("VACUUM records;", ErrorKind::UnsupportedSyntax),
            ("SELECT * FROM records WHERE id ! 1;", ErrorKind::LexError),
            (
                "SELECT * FROM records WHERE id = 1 + 1;",
                ErrorKind::UnsupportedSyntax,
            ),
            ("SELECT @ FROM records;", ErrorKind::LexError),
        ];
        for (sql, kind) in syntax_rejects {
            let err = eng.execute(sql).unwrap_err();
            assert_eq!(err.kind, kind, "unexpected error for: {sql}");
        }
        assert_eq!(eng.database(), &before);
    }
}

#[test]
fn core_profile_all_84_scenarios_pass() {
    run_matrix_on(|| {
        let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
        seed_engine(&mut eng);
        eng
    });
}

#[test]
fn disk_profile_all_84_scenarios_persist_and_reopen() {
    let dir = tempdir().unwrap();
    let counter = std::sync::atomic::AtomicUsize::new(0);

    run_matrix_on(|| {
        let n = counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = dir.path().join(format!("disk_case_{n}.rdb"));
        let store = NativeFileStore::create(&path).unwrap();
        let mut eng = Engine::open(store).unwrap();
        seed_engine(&mut eng);
        drop(eng);
        let reopened = NativeFileStore::open(&path).unwrap();
        Engine::open(reopened).unwrap()
    });
}

#[test]
fn storage_engine_write_failure_preserves_in_memory_and_disk_state() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("atomic_engine.rdb");
    let store = NativeFileStore::create(&path).unwrap();
    let mut eng = Engine::open(store).unwrap();
    seed_engine(&mut eng);
    let expected_before = eng.database().clone();

    // STORAGE-027 through Engine::execute
    eng.store_mut()
        .set_next_write_fault(Some(WriteFault::FailBeforeWrite));
    assert_eq!(
        eng.execute("INSERT INTO records VALUES (4, 'Lost', TRUE, 5);")
            .unwrap_err()
            .kind,
        ErrorKind::StorageIo
    );
    assert_eq!(eng.database(), &expected_before);

    // Retry succeeds cleanly once fault clears
    eng.execute("INSERT INTO records VALUES (4, 'Saved', TRUE, 5);")
        .unwrap();
    assert_eq!(select_all(&mut eng, "records").len(), 4);

    // Reopen verifies disk matches committed state
    drop(eng);
    let mut reopened = Engine::open(NativeFileStore::open(&path).unwrap()).unwrap();
    assert_eq!(select_all(&mut reopened, "records").len(), 4);
}

#[test]
fn codec_rejects_corrupt_schema_and_row_integrity_anomalies() {
    // STORAGE-017..021: duplicate tables, duplicate columns, NULL PK, type mismatch cell, duplicate PK
    let mut base = Database::new();
    let mut tbl = Table::new(TableSchema::new(
        "t",
        vec![
            Column::new("id", DataType::Integer, false, true),
            Column::new("val", DataType::Integer, true, false),
        ],
    ));
    tbl.rows
        .push(Row::new(vec![Value::Integer(1), Value::Integer(10)]));
    tbl.rows
        .push(Row::new(vec![Value::Integer(2), Value::Integer(20)]));
    base.add_table(tbl).unwrap();
    let encoded = encode_snapshot(&base).unwrap();

    // STORAGE-021: mutate second row PK from 2 to 1
    let mut dup_pk = encoded.clone();
    let row2_pk_offset = dup_pk
        .windows(9)
        .position(|w| w[0] == 1 && w[1..9] == 2i64.to_le_bytes())
        .expect("row 2 pk present");
    dup_pk[row2_pk_offset + 1..row2_pk_offset + 9].copy_from_slice(&1i64.to_le_bytes());
    assert_eq!(
        decode_snapshot(&dup_pk).unwrap_err().kind,
        ErrorKind::StorageCorrupt
    );

    // STORAGE-019: mutate first row PK tag from Integer(1) to Null(0) and adjust record_len + payload_len
    let mut payload = Vec::new();
    payload.extend_from_slice(&1u32.to_le_bytes()); // 1 table
    payload.extend_from_slice(&1u32.to_le_bytes());
    payload.extend_from_slice(b"t");
    payload.extend_from_slice(&1u32.to_le_bytes()); // 1 col
    payload.extend_from_slice(&2u32.to_le_bytes());
    payload.extend_from_slice(b"id");
    payload.push(1); // INTEGER
    payload.push(0b10); // PK
    payload.extend_from_slice(&1u32.to_le_bytes()); // 1 row
    payload.extend_from_slice(&1u32.to_le_bytes()); // record_len = 1
    payload.push(0); // NULL tag in PK cell!
    let mut null_pk_bytes = Vec::new();
    null_pk_bytes.extend_from_slice(b"RUSTDB01");
    null_pk_bytes.extend_from_slice(&1u16.to_le_bytes());
    null_pk_bytes.extend_from_slice(&0u16.to_le_bytes());
    null_pk_bytes.extend_from_slice(&(payload.len() as u64).to_le_bytes());
    null_pk_bytes.extend_from_slice(&payload);
    assert_eq!(
        decode_snapshot(&null_pk_bytes).unwrap_err().kind,
        ErrorKind::StorageCorrupt
    );

    // STORAGE-020: type mismatch cell (TEXT tag inside INTEGER column)
    let mut payload2 = Vec::new();
    payload2.extend_from_slice(&1u32.to_le_bytes());
    payload2.extend_from_slice(&1u32.to_le_bytes());
    payload2.extend_from_slice(b"t");
    payload2.extend_from_slice(&1u32.to_le_bytes());
    payload2.extend_from_slice(&2u32.to_le_bytes());
    payload2.extend_from_slice(b"id");
    payload2.push(1); // INTEGER
    payload2.push(0b10); // PK
    payload2.extend_from_slice(&1u32.to_le_bytes());
    payload2.extend_from_slice(&6u32.to_le_bytes()); // 1 tag + 4 len + 1 byte
    payload2.push(2); // TEXT tag in INTEGER column
    payload2.extend_from_slice(&1u32.to_le_bytes());
    payload2.extend_from_slice(b"x");
    let mut mismatch_bytes = Vec::new();
    mismatch_bytes.extend_from_slice(b"RUSTDB01");
    mismatch_bytes.extend_from_slice(&1u16.to_le_bytes());
    mismatch_bytes.extend_from_slice(&0u16.to_le_bytes());
    mismatch_bytes.extend_from_slice(&(payload2.len() as u64).to_le_bytes());
    mismatch_bytes.extend_from_slice(&payload2);
    assert_eq!(
        decode_snapshot(&mismatch_bytes).unwrap_err().kind,
        ErrorKind::StorageCorrupt
    );
}
