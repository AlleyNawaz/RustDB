use rustdb_engine::{Engine, ErrorKind, MemoryStore, QueryResult, Value};

fn select_rows(eng: &mut Engine<MemoryStore>, sql: &str) -> (Vec<String>, Vec<Vec<Value>>) {
    match eng.execute(sql).unwrap() {
        QueryResult::Select { columns, rows, .. } => (columns, rows),
        other => panic!("expected Select for `{sql}`, got {other:?}"),
    }
}

#[test]
fn multi_row_insert_is_atomic() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute(
        "CREATE TABLE items (id INTEGER PRIMARY KEY, price INTEGER NOT NULL CHECK (price > 0));",
    )
    .unwrap();

    let res = eng
        .execute("INSERT INTO items VALUES (1, 10), (2, 20), (3, 30);")
        .unwrap();
    assert!(matches!(
        res,
        QueryResult::Command {
            affected_rows: 3,
            ..
        }
    ));

    // Batch with duplicate PK inside tuple 2 rolls back ALL rows in the batch.
    let err = eng
        .execute("INSERT INTO items VALUES (4, 40), (2, 50);")
        .unwrap_err();
    assert_eq!(err.kind, ErrorKind::PrimaryKeyViolation);

    // Batch with intra-batch duplicate PK also rolls back atomically.
    let err2 = eng
        .execute("INSERT INTO items VALUES (5, 50), (5, 60);")
        .unwrap_err();
    assert_eq!(err2.kind, ErrorKind::PrimaryKeyViolation);

    let (_, rows) = select_rows(&mut eng, "SELECT id FROM items ORDER BY id ASC;");
    assert_eq!(
        rows,
        vec![
            vec![Value::Integer(1)],
            vec![Value::Integer(2)],
            vec![Value::Integer(3)],
        ]
    );
}

#[test]
fn inner_and_left_joins_with_aliases_ambiguity_checks_and_explain() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);")
        .unwrap();
    eng.execute(
        "CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), amount INTEGER NOT NULL);",
    )
    .unwrap();
    eng.execute("INSERT INTO users VALUES (1, 'Amina'), (2, 'Bilal'), (3, 'Sana');")
        .unwrap();
    eng.execute("INSERT INTO orders VALUES (10, 1, 50), (11, 1, 75), (12, 2, 120);")
        .unwrap();

    // Unqualified `id` across joined tables returns AmbiguousColumn.
    let ambig = eng
        .execute("SELECT id FROM users AS u INNER JOIN orders AS o ON u.id = o.user_id;")
        .unwrap_err();
    assert_eq!(ambig.kind, ErrorKind::AmbiguousColumn);

    // INNER JOIN with aliases + ORDER BY
    let (cols, rows) = select_rows(
        &mut eng,
        "SELECT u.name AS customer, o.amount FROM users AS u INNER JOIN orders AS o ON u.id = o.user_id ORDER BY o.id ASC;",
    );
    assert_eq!(cols, vec!["customer", "amount"]);
    assert_eq!(
        rows,
        vec![
            vec![Value::Text("Amina".to_string()), Value::Integer(50)],
            vec![Value::Text("Amina".to_string()), Value::Integer(75)],
            vec![Value::Text("Bilal".to_string()), Value::Integer(120)],
        ]
    );

    // LEFT OUTER JOIN preserves unmatched user 'Sana' with NULL amount.
    let (_, left_rows) = select_rows(
        &mut eng,
        "SELECT u.name, o.amount FROM users AS u LEFT OUTER JOIN orders AS o ON u.id = o.user_id ORDER BY u.id ASC, o.id ASC;",
    );
    assert_eq!(
        left_rows,
        vec![
            vec![Value::Text("Amina".to_string()), Value::Integer(50)],
            vec![Value::Text("Amina".to_string()), Value::Integer(75)],
            vec![Value::Text("Bilal".to_string()), Value::Integer(120)],
            vec![Value::Text("Sana".to_string()), Value::Null],
        ]
    );

    // EXPLAIN reports HashInnerJoin for equi-join.
    let (_, plan) = select_rows(
        &mut eng,
        "EXPLAIN SELECT u.name, o.amount FROM users AS u INNER JOIN orders AS o ON u.id = o.user_id;",
    );
    assert!(
        plan.iter()
            .any(|r| matches!(&r[1], Value::Text(op) if op == "HashInnerJoin"))
    );
}

#[test]
fn aggregates_group_by_having_and_distinct() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute(
        "CREATE TABLE sales (id INTEGER PRIMARY KEY, region TEXT NOT NULL, amount INTEGER);",
    )
    .unwrap();

    // Empty table ungrouped aggregate -> COUNT(*) = 0, SUM = NULL, AVG = NULL.
    let (_, empty_agg) = select_rows(
        &mut eng,
        "SELECT COUNT(*) AS cnt, SUM(amount) AS total, AVG(amount) AS mean FROM sales;",
    );
    assert_eq!(
        empty_agg,
        vec![vec![Value::Integer(0), Value::Null, Value::Null]]
    );

    eng.execute(
        "INSERT INTO sales VALUES
            (1, 'north', 10),
            (2, 'north', 20),
            (3, 'north', NULL),
            (4, 'south', 15),
            (5, 'west', 5),
            (6, 'west', 5);",
    )
    .unwrap();

    let (cols, grouped) = select_rows(
        &mut eng,
        "SELECT region, COUNT(*) AS rows_in_grp, COUNT(amount) AS non_null, COUNT(DISTINCT amount) AS uniq_amt, SUM(amount) AS total, AVG(amount) AS mean, MIN(amount) AS lo, MAX(amount) AS hi
         FROM sales
         GROUP BY region
         HAVING COUNT(*) >= 2
         ORDER BY total DESC;",
    );
    assert_eq!(
        cols,
        vec![
            "region",
            "rows_in_grp",
            "non_null",
            "uniq_amt",
            "total",
            "mean",
            "lo",
            "hi"
        ]
    );
    assert_eq!(
        grouped,
        vec![
            vec![
                Value::Text("north".to_string()),
                Value::Integer(3),
                Value::Integer(2),
                Value::Integer(2),
                Value::Integer(30),
                Value::Text("15".to_string()),
                Value::Integer(10),
                Value::Integer(20),
            ],
            vec![
                Value::Text("west".to_string()),
                Value::Integer(2),
                Value::Integer(2),
                Value::Integer(1),
                Value::Integer(10),
                Value::Text("5".to_string()),
                Value::Integer(5),
                Value::Integer(5),
            ],
        ]
    );

    // SELECT DISTINCT
    let (_, dist) = select_rows(
        &mut eng,
        "SELECT DISTINCT region FROM sales ORDER BY region ASC;",
    );
    assert_eq!(
        dist,
        vec![
            vec![Value::Text("north".to_string())],
            vec![Value::Text("south".to_string())],
            vec![Value::Text("west".to_string())],
        ]
    );
}

#[test]
fn like_in_and_between_predicates_follow_sql_three_valued_logic() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE docs (id INTEGER PRIMARY KEY, code TEXT, score INTEGER);")
        .unwrap();
    eng.execute(
        "INSERT INTO docs VALUES
            (1, 'db_alpha', 10),
            (2, 'db%beta', 25),
            (3, 'web_gamma', 50),
            (4, NULL, NULL);",
    )
    .unwrap();

    // LIKE with ESCAPE for literal '%'
    let (_, like_rows) = select_rows(
        &mut eng,
        "SELECT id FROM docs WHERE code LIKE 'db!%%' ESCAPE '!' ORDER BY id ASC;",
    );
    assert_eq!(like_rows, vec![vec![Value::Integer(2)]]);

    // LIKE with '_' single-char wildcard ('db%beta' has 7 chars: 'db' + 5 chars)
    let (_, under_rows) = select_rows(
        &mut eng,
        "SELECT id FROM docs WHERE code LIKE 'db_____' ORDER BY id ASC;",
    );
    assert_eq!(under_rows, vec![vec![Value::Integer(2)]]);

    // IN and NOT IN with NULL semantics: `x NOT IN (10, NULL)` evaluates to UNKNOWN -> 0 rows!
    let (_, in_rows) = select_rows(
        &mut eng,
        "SELECT id FROM docs WHERE score IN (10, 50) ORDER BY id ASC;",
    );
    assert_eq!(
        in_rows,
        vec![vec![Value::Integer(1)], vec![Value::Integer(3)]]
    );

    let (_, not_in_with_null) = select_rows(
        &mut eng,
        "SELECT id FROM docs WHERE score NOT IN (10, NULL);",
    );
    assert!(not_in_with_null.is_empty());

    // BETWEEN and NOT BETWEEN (NULL row excluded from both)
    let (_, between_rows) = select_rows(
        &mut eng,
        "SELECT id FROM docs WHERE score BETWEEN 10 AND 30 ORDER BY id ASC;",
    );
    assert_eq!(
        between_rows,
        vec![vec![Value::Integer(1)], vec![Value::Integer(2)]]
    );

    let (_, not_between) = select_rows(
        &mut eng,
        "SELECT id FROM docs WHERE score NOT BETWEEN 10 AND 30 ORDER BY id ASC;",
    );
    assert_eq!(not_between, vec![vec![Value::Integer(3)]]);
}

#[test]
fn bare_table_aliases_work_in_join_and_group_by() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE parents (pid INTEGER PRIMARY KEY, tag TEXT NOT NULL);")
        .unwrap();
    eng.execute(
        "CREATE TABLE entries (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL, score INTEGER NOT NULL);",
    )
    .unwrap();
    eng.execute("INSERT INTO parents VALUES (1, 'sec'), (2, 'perf');")
        .unwrap();
    eng.execute("INSERT INTO entries VALUES (1, 1, 100), (2, 2, 50);")
        .unwrap();

    let (_, rows) = select_rows(
        &mut eng,
        "SELECT p.tag, COUNT(*) AS n, SUM(e.score) AS total \
         FROM parents p INNER JOIN entries e ON p.pid = e.parent_id \
         GROUP BY p.tag HAVING SUM(e.score) >= 50 ORDER BY total DESC;",
    );
    assert_eq!(
        rows,
        vec![
            vec![
                Value::Text("sec".into()),
                Value::Integer(1),
                Value::Integer(100),
            ],
            vec![
                Value::Text("perf".into()),
                Value::Integer(1),
                Value::Integer(50),
            ],
        ]
    );
}
