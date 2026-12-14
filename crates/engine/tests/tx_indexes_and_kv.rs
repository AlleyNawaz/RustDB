use rustdb_engine::{
    Engine, ErrorKind, MemoryStore, QueryResult, StorageBackend, Value, encode_snapshot,
};

fn rows_of(eng: &mut Engine<MemoryStore>, sql: &str) -> Vec<Vec<Value>> {
    match eng.execute(sql).unwrap() {
        QueryResult::Select { rows, .. } => rows,
        other => panic!("expected Select for `{sql}`, got {other:?}"),
    }
}

#[test]
fn explicit_transactions_savepoints_and_atomic_commit_writes() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE ledger (id INTEGER PRIMARY KEY, balance INTEGER NOT NULL);")
        .unwrap();
    eng.execute("INSERT INTO ledger VALUES (1, 100), (2, 100);")
        .unwrap();
    let writes_before_tx = eng.store().write_count();

    // BEGIN buffers mutations without touching underlying storage until COMMIT.
    eng.execute("BEGIN;").unwrap();
    assert!(eng.in_transaction());
    eng.execute("UPDATE ledger SET balance = 50 WHERE id = 1;")
        .unwrap();
    eng.execute("SAVEPOINT mid;").unwrap();
    assert_eq!(eng.savepoint_depth(), 1);
    eng.execute("UPDATE ledger SET balance = 999 WHERE id = 2;")
        .unwrap();
    assert_eq!(eng.store().write_count(), writes_before_tx);

    // ROLLBACK TO SAVEPOINT reverts second update while preserving first update.
    eng.execute("ROLLBACK TO SAVEPOINT mid;").unwrap();
    assert_eq!(
        rows_of(&mut eng, "SELECT id, balance FROM ledger ORDER BY id ASC;"),
        vec![
            vec![Value::Integer(1), Value::Integer(50)],
            vec![Value::Integer(2), Value::Integer(100)],
        ]
    );
    eng.execute("RELEASE SAVEPOINT mid;").unwrap();
    assert_eq!(eng.savepoint_depth(), 0);

    // Full ROLLBACK reverts entire transaction with zero writes.
    eng.execute("ROLLBACK;").unwrap();
    assert!(!eng.in_transaction());
    assert_eq!(eng.store().write_count(), writes_before_tx);
    assert_eq!(
        rows_of(&mut eng, "SELECT id, balance FROM ledger ORDER BY id ASC;"),
        vec![
            vec![Value::Integer(1), Value::Integer(100)],
            vec![Value::Integer(2), Value::Integer(100)],
        ]
    );

    // COMMIT persists entire transaction in exactly 1 atomic storage write.
    eng.execute("BEGIN TRANSACTION;").unwrap();
    eng.execute("UPDATE ledger SET balance = 60 WHERE id = 1;")
        .unwrap();
    eng.execute("UPDATE ledger SET balance = 140 WHERE id = 2;")
        .unwrap();
    assert_eq!(eng.store().write_count(), writes_before_tx);
    eng.execute("COMMIT;").unwrap();
    assert!(!eng.in_transaction());
    assert_eq!(eng.store().write_count(), writes_before_tx + 1);
    assert_eq!(
        rows_of(&mut eng, "SELECT id, balance FROM ledger ORDER BY id ASC;"),
        vec![
            vec![Value::Integer(1), Value::Integer(60)],
            vec![Value::Integer(2), Value::Integer(140)],
        ]
    );

    // Errors outside transaction.
    assert_eq!(
        eng.execute("COMMIT;").unwrap_err().kind,
        ErrorKind::TransactionError
    );
    assert_eq!(
        eng.execute("ROLLBACK;").unwrap_err().kind,
        ErrorKind::TransactionError
    );
}

#[test]
fn secondary_btree_indexes_match_seqscan_equivalence_and_persist() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE scores (id INTEGER PRIMARY KEY, player TEXT NOT NULL, pts INTEGER);")
        .unwrap();
    eng.execute(
        "INSERT INTO scores VALUES
            (1, 'alice', 40),
            (2, 'bob', 85),
            (3, 'cara', 85),
            (4, 'dan', 120),
            (5, 'eva', NULL);",
    )
    .unwrap();

    // Baseline unindexed results for equivalence check.
    let eq_seq = rows_of(
        &mut eng,
        "SELECT id, player FROM scores WHERE pts = 85 ORDER BY id ASC;",
    );
    let range_seq = rows_of(
        &mut eng,
        "SELECT id, player FROM scores WHERE pts BETWEEN 40 AND 100 ORDER BY id ASC;",
    );
    let gt_seq = rows_of(
        &mut eng,
        "SELECT id, player FROM scores WHERE pts > 50 AND player != 'bob' ORDER BY id ASC;",
    );

    // UNIQUE INDEX rejected on non-unique `pts` column (85 duplicated).
    assert_eq!(
        eng.execute("CREATE UNIQUE INDEX idx_pts_uniq ON scores (pts);")
            .unwrap_err()
            .kind,
        ErrorKind::UniqueViolation
    );

    // Non-unique ordered B-Tree index + unique index on `player`.
    eng.execute("CREATE INDEX idx_scores_pts ON scores (pts);")
        .unwrap();
    eng.execute("CREATE UNIQUE INDEX idx_scores_player ON scores (player);")
        .unwrap();

    // Duplicate player now rejected by UNIQUE INDEX.
    assert_eq!(
        eng.execute("INSERT INTO scores VALUES (6, 'alice', 99);")
            .unwrap_err()
            .kind,
        ErrorKind::UniqueViolation
    );

    // EXPLAIN confirms SecondaryIndexScan and SecondaryIndexRangeScan.
    let plan_eq = rows_of(&mut eng, "EXPLAIN SELECT id FROM scores WHERE pts = 85;");
    assert!(
        plan_eq
            .iter()
            .any(|r| matches!(&r[1], Value::Text(op) if op == "SecondaryIndexScan"))
    );
    let plan_range = rows_of(
        &mut eng,
        "EXPLAIN SELECT id FROM scores WHERE pts BETWEEN 40 AND 100;",
    );
    assert!(
        plan_range
            .iter()
            .any(|r| matches!(&r[1], Value::Text(op) if op == "SecondaryIndexRangeScan"))
    );

    // Indexed queries match SeqScan results bit-for-bit.
    assert_eq!(
        rows_of(
            &mut eng,
            "SELECT id, player FROM scores WHERE pts = 85 ORDER BY id ASC;"
        ),
        eq_seq
    );
    assert_eq!(
        rows_of(
            &mut eng,
            "SELECT id, player FROM scores WHERE pts BETWEEN 40 AND 100 ORDER BY id ASC;"
        ),
        range_seq
    );
    assert_eq!(
        rows_of(
            &mut eng,
            "SELECT id, player FROM scores WHERE pts > 50 AND player != 'bob' ORDER BY id ASC;"
        ),
        gt_seq
    );

    // Snapshot v2 roundtrip preserves indexes and rebuilds B-Tree on reopen.
    let snap = encode_snapshot(eng.database()).unwrap();
    let mut reopened = Engine::open(MemoryStore::from_bytes(snap).unwrap()).unwrap();
    assert_eq!(reopened.database().index_count(), 2);
    let plan_reopened = rows_of(
        &mut reopened,
        "EXPLAIN SELECT id FROM scores WHERE pts = 85;",
    );
    assert!(
        plan_reopened
            .iter()
            .any(|r| matches!(&r[1], Value::Text(op) if op == "SecondaryIndexScan"))
    );

    reopened.execute("DROP INDEX idx_scores_pts;").unwrap();
    assert_eq!(reopened.database().index_count(), 1);
}

#[test]
fn bounded_kv_store_supports_deterministic_ttl_and_v2_persistence() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.set_clock_ms(10_000);

    eng.execute("KV SET 'session:1' 'active' EX 30;").unwrap();
    eng.execute("KV SET 'app:theme' 'dark';").unwrap();

    assert_eq!(
        rows_of(&mut eng, "KV GET 'session:1';"),
        vec![vec![
            Value::Text("session:1".to_string()),
            Value::Text("active".to_string()),
            Value::Integer(30),
        ]]
    );
    assert_eq!(
        rows_of(&mut eng, "KV TTL 'app:theme';"),
        vec![vec![
            Value::Text("app:theme".to_string()),
            Value::Integer(-1),
        ]]
    );
    assert_eq!(
        rows_of(&mut eng, "KV EXISTS 'session:1';"),
        vec![vec![
            Value::Text("session:1".to_string()),
            Value::Boolean(true),
        ]]
    );
    assert_eq!(rows_of(&mut eng, "KV KEYS 'session:';").len(), 1);

    // Persist to v2 snapshot and reload with clock advanced past expiration.
    let bytes = encode_snapshot(eng.database()).unwrap();
    let mut reopened = Engine::open(MemoryStore::from_bytes(bytes).unwrap()).unwrap();
    reopened.set_clock_ms(45_000); // 35s later -> session:1 (30s TTL) expired!

    assert_eq!(
        rows_of(&mut reopened, "KV GET 'session:1';"),
        vec![vec![
            Value::Text("session:1".to_string()),
            Value::Null,
            Value::Integer(-2),
        ]]
    );
    assert_eq!(
        rows_of(&mut reopened, "KV EXISTS 'session:1';"),
        vec![vec![
            Value::Text("session:1".to_string()),
            Value::Boolean(false),
        ]]
    );
    assert_eq!(
        rows_of(&mut reopened, "KV GET 'app:theme';"),
        vec![vec![
            Value::Text("app:theme".to_string()),
            Value::Text("dark".to_string()),
            Value::Integer(-1),
        ]]
    );

    reopened.execute("KV DEL 'app:theme';").unwrap();
    assert!(rows_of(&mut reopened, "KV KEYS;").is_empty());
}
