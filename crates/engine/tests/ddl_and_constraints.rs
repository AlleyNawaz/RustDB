use rustdb_engine::{
    Engine, ErrorKind, MemoryStore, QueryResult, SNAPSHOT_FLAG_CRC32, SNAPSHOT_VERSION,
    SNAPSHOT_VERSION_V2, Value, decode_snapshot, encode_snapshot,
};

#[test]
fn create_if_not_exists_and_drop_table_if_exists() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL);")
        .unwrap();
    let noop = eng
        .execute("CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY);")
        .unwrap();
    assert!(matches!(
        noop,
        QueryResult::Command {
            affected_rows: 0,
            ..
        }
    ));

    eng.execute("INSERT INTO items VALUES (1, 'alpha');")
        .unwrap();
    let dropped = eng.execute("DROP TABLE items;").unwrap();
    assert!(matches!(
        dropped,
        QueryResult::Command {
            affected_rows: 1,
            ..
        }
    ));
    assert!(eng.list_tables().is_empty());

    let drop_missing = eng.execute("DROP TABLE items;").unwrap_err();
    assert_eq!(drop_missing.kind, ErrorKind::TableNotFound);

    let drop_noop = eng.execute("DROP TABLE IF EXISTS items;").unwrap();
    assert!(matches!(
        drop_noop,
        QueryResult::Command {
            affected_rows: 0,
            ..
        }
    ));
}

#[test]
fn unique_default_and_check_constraints_enforced_and_persisted_in_v2() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute(
        "CREATE TABLE accounts (
            id INTEGER PRIMARY KEY,
            email TEXT UNIQUE,
            role TEXT NOT NULL DEFAULT 'member',
            balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
        );",
    )
    .unwrap();

    // Omitted columns pick up DEFAULT values.
    eng.execute("INSERT INTO accounts (id, email) VALUES (1, 'a@example.com');")
        .unwrap();
    // Multiple NULLs allowed on UNIQUE column per SQL standard.
    eng.execute("INSERT INTO accounts (id, email) VALUES (2, NULL);")
        .unwrap();
    eng.execute("INSERT INTO accounts (id, email, balance) VALUES (3, NULL, 50);")
        .unwrap();

    // Duplicate non-null UNIQUE rejected without mutating DB.
    let dup = eng
        .execute("INSERT INTO accounts (id, email) VALUES (4, 'a@example.com');")
        .unwrap_err();
    assert_eq!(dup.kind, ErrorKind::UniqueViolation);

    // CHECK violation on INSERT and UPDATE rejected atomically.
    let bad_ins = eng
        .execute("INSERT INTO accounts (id, email, balance) VALUES (5, 'b@example.com', -10);")
        .unwrap_err();
    assert_eq!(bad_ins.kind, ErrorKind::CheckViolation);

    let bad_upd = eng
        .execute("UPDATE accounts SET balance = -1 WHERE id = 1;")
        .unwrap_err();
    assert_eq!(bad_upd.kind, ErrorKind::CheckViolation);

    // Verify DEFAULT values persisted accurately via v2 CRC32 snapshot roundtrip.
    let bytes = encode_snapshot(eng.database()).unwrap();
    assert_eq!(
        u16::from_le_bytes([bytes[8], bytes[9]]),
        SNAPSHOT_VERSION_V2
    );
    assert_eq!(
        u16::from_le_bytes([bytes[10], bytes[11]]),
        SNAPSHOT_FLAG_CRC32
    );

    // Flip a single bit in payload -> CRC32 strictly rejects it.
    let mut flipped = bytes.clone();
    flipped[24] ^= 0x01;
    assert_eq!(
        decode_snapshot(&flipped).unwrap_err().kind,
        ErrorKind::StorageCorrupt
    );

    // Reopen from raw bytes and verify constraints remain enforced after reload.
    let mut reopened = Engine::open(MemoryStore::from_bytes(bytes).unwrap()).unwrap();
    let res = reopened
        .execute("SELECT id, role, balance FROM accounts WHERE id = 1;")
        .unwrap();
    match res {
        QueryResult::Select { rows, .. } => {
            assert_eq!(
                rows,
                vec![vec![
                    Value::Integer(1),
                    Value::Text("member".to_string()),
                    Value::Integer(0),
                ]]
            );
        }
        _ => panic!("expected Select"),
    }
    assert_eq!(
        reopened
            .execute("INSERT INTO accounts (id, email) VALUES (9, 'a@example.com');")
            .unwrap_err()
            .kind,
        ErrorKind::UniqueViolation
    );
    assert_eq!(
        reopened
            .execute("UPDATE accounts SET balance = -5 WHERE id = 3;")
            .unwrap_err()
            .kind,
        ErrorKind::CheckViolation
    );
}

#[test]
fn foreign_keys_restrict_cascade_and_drop_protection() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL);")
        .unwrap();
    eng.execute(
        "CREATE TABLE tasks (
            id INTEGER PRIMARY KEY,
            team_id INTEGER REFERENCES teams(id) ON DELETE RESTRICT,
            title TEXT NOT NULL
        );",
    )
    .unwrap();
    eng.execute(
        "CREATE TABLE comments (
            id INTEGER PRIMARY KEY,
            task_id INTEGER NOT NULL,
            body TEXT NOT NULL,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );",
    )
    .unwrap();

    eng.execute("INSERT INTO teams VALUES (1, 'Core');")
        .unwrap();
    // Orphan FK insert rejected.
    assert_eq!(
        eng.execute("INSERT INTO tasks VALUES (10, 999, 'Bad');")
            .unwrap_err()
            .kind,
        ErrorKind::ForeignKeyViolation
    );
    // NULL FK permitted on nullable column.
    eng.execute("INSERT INTO tasks VALUES (10, NULL, 'Unassigned');")
        .unwrap();
    eng.execute("INSERT INTO tasks VALUES (11, 1, 'Build engine');")
        .unwrap();
    eng.execute("INSERT INTO comments VALUES (100, 11, 'Looking good');")
        .unwrap();

    // ON DELETE RESTRICT refuses deleting referenced team.
    assert_eq!(
        eng.execute("DELETE FROM teams WHERE id = 1;")
            .unwrap_err()
            .kind,
        ErrorKind::ForeignKeyViolation
    );
    // DROP TABLE refuses dropping referenced parent table.
    assert_eq!(
        eng.execute("DROP TABLE teams;").unwrap_err().kind,
        ErrorKind::ForeignKeyViolation
    );

    // ON DELETE CASCADE removes child comments when parent task is deleted.
    eng.execute("DELETE FROM tasks WHERE id = 11;").unwrap();
    let rem_comments = eng.execute("SELECT id FROM comments;").unwrap();
    match rem_comments {
        QueryResult::Select { rows, .. } => assert!(rows.is_empty()),
        _ => panic!("expected Select"),
    }

    // Now team 1 has no referencing tasks and can be deleted cleanly.
    eng.execute("DELETE FROM teams WHERE id = 1;").unwrap();
}

#[test]
fn alter_table_rename_add_rename_and_drop_columns_atomically() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE docs (id INTEGER PRIMARY KEY, title TEXT NOT NULL);")
        .unwrap();
    eng.execute("INSERT INTO docs VALUES (1, 'Guide');")
        .unwrap();

    // Pure v1 schema still writes exact v1 binary version.
    let v1_bytes = encode_snapshot(eng.database()).unwrap();
    assert_eq!(
        u16::from_le_bytes([v1_bytes[8], v1_bytes[9]]),
        SNAPSHOT_VERSION
    );

    // ADD COLUMN with NOT NULL without DEFAULT rejected when table has rows.
    assert_eq!(
        eng.execute("ALTER TABLE docs ADD COLUMN slug TEXT NOT NULL;")
            .unwrap_err()
            .kind,
        ErrorKind::NotNullViolation
    );

    // ADD COLUMN with DEFAULT backfills existing rows.
    eng.execute(
        "ALTER TABLE docs ADD COLUMN views INTEGER NOT NULL DEFAULT 10 CHECK (views >= 0);",
    )
    .unwrap();
    eng.execute("ALTER TABLE docs RENAME COLUMN title TO heading;")
        .unwrap();
    eng.execute("ALTER TABLE docs RENAME TO articles;").unwrap();

    let rows = match eng
        .execute("SELECT id, heading, views FROM articles WHERE id = 1;")
        .unwrap()
    {
        QueryResult::Select { rows, .. } => rows,
        _ => panic!("expected Select"),
    };
    assert_eq!(
        rows,
        vec![vec![
            Value::Integer(1),
            Value::Text("Guide".to_string()),
            Value::Integer(10),
        ]]
    );

    eng.execute("ALTER TABLE articles DROP COLUMN views;")
        .unwrap();
    assert_eq!(eng.table_schema("articles").unwrap().columns.len(), 2);
}
