use rustdb_engine::{
    Column, DataType, Database, Engine, ErrorKind, MAX_IN_LIST_ITEMS, MAX_KV_TTL_SECONDS,
    MAX_PREDICATE_DEPTH, MAX_SCRIPT_STATEMENTS, MemoryStore, QueryResult, Row, Table, TableSchema,
    Value, decode_snapshot, encode_snapshot, parse_sql, split_sql_statements,
};

fn query_rows(eng: &mut Engine<MemoryStore>, sql: &str) -> Vec<Vec<Value>> {
    match eng.execute(sql).unwrap() {
        QueryResult::Select { rows, .. } => rows,
        other => panic!("expected Select for `{sql}`, got {other:?}"),
    }
}

/// Deterministic xorshift64 PRNG so fuzzing regression runs are 100% reproducible.
struct Rng(u64);
impl Rng {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn usize(&mut self, bound: usize) -> usize {
        (self.next_u64() as usize) % bound
    }
}

#[test]
fn parser_and_splitter_enforce_bounds_and_survive_adversarial_fuzzing() {
    // 1. Deeply nested parentheses / NOT chains reject with LimitExceeded (no stack overflow)
    let deep_parens = format!(
        "SELECT * FROM t WHERE {}id = 1{};",
        "(".repeat(MAX_PREDICATE_DEPTH + 20),
        ")".repeat(MAX_PREDICATE_DEPTH + 20)
    );
    assert_eq!(
        parse_sql(&deep_parens).unwrap_err().kind,
        ErrorKind::LimitExceeded
    );

    let deep_not = format!(
        "SELECT * FROM t WHERE {} id = 1;",
        "NOT ".repeat(MAX_PREDICATE_DEPTH + 10)
    );
    assert_eq!(
        parse_sql(&deep_not).unwrap_err().kind,
        ErrorKind::LimitExceeded
    );

    // 2. Oversized IN (...) list rejected with LimitExceeded
    let big_in_vals: Vec<String> = (0..=MAX_IN_LIST_ITEMS).map(|i| i.to_string()).collect();
    let big_in_sql = format!("SELECT * FROM t WHERE id IN ({});", big_in_vals.join(","));
    assert_eq!(
        parse_sql(&big_in_sql).unwrap_err().kind,
        ErrorKind::LimitExceeded
    );

    // 3. Oversized KV EX rejected cleanly
    let huge_ex = format!("KV SET 'k' 'v' EX {};", MAX_KV_TTL_SECONDS + 1);
    assert_eq!(
        parse_sql(&huge_ex).unwrap_err().kind,
        ErrorKind::LimitExceeded
    );
    assert_eq!(
        parse_sql("KV SET 'k' 'v' EX 9223372036854775807;")
            .unwrap_err()
            .kind,
        ErrorKind::LimitExceeded
    );

    // 4. Script splitter rejects NUL bytes and excessive statement counts
    assert_eq!(
        split_sql_statements("SELECT 1;\0SELECT 2;")
            .unwrap_err()
            .kind,
        ErrorKind::LexError
    );
    assert_eq!(
        split_sql_statements("-- comment \0\nSELECT 1;")
            .unwrap_err()
            .kind,
        ErrorKind::LexError
    );
    let too_many_stmts = "BEGIN;".repeat(MAX_SCRIPT_STATEMENTS + 1);
    assert_eq!(
        split_sql_statements(&too_many_stmts).unwrap_err().kind,
        ErrorKind::LimitExceeded
    );

    // 5. Bounded deterministic parser fuzz corpus (2,000 mutated SQL strings; 0 panics)
    let fragments = [
        "SELECT ",
        "FROM ",
        "WHERE ",
        "INNER JOIN ",
        "LEFT OUTER JOIN ",
        "ON ",
        "GROUP BY ",
        "HAVING ",
        "ORDER BY ",
        "LIMIT ",
        "OFFSET ",
        "CREATE TABLE ",
        "ALTER TABLE ",
        "DROP TABLE ",
        "CREATE UNIQUE INDEX ",
        "INSERT INTO ",
        "VALUES ",
        "UPDATE ",
        "DELETE ",
        "BEGIN",
        "COMMIT",
        "ROLLBACK TO ",
        "SAVEPOINT ",
        "KV SET ",
        "KV GET ",
        "EXPLAIN ",
        "(",
        ")",
        ",",
        ";",
        ".",
        "=",
        "!=",
        "<>",
        "<=",
        ">=",
        "'abc''def'",
        "'unterminated",
        "123",
        "-9223372036854775808",
        "9223372036854775807",
        "99999999999999999999",
        "NULL",
        "TRUE",
        "FALSE",
        "NOT ",
        "AND ",
        "OR ",
        "LIKE ",
        "IN ",
        "BETWEEN ",
        "ESCAPE ",
        "COUNT(*) ",
        "SUM(x) ",
        "AVG(x) ",
        "DISTINCT ",
        "t1 ",
        "c1 ",
        "-- comment\n",
        "\0",
        "@",
    ];
    let mut rng = Rng(0xDEAD_BEEF_CAFE_BABEu64);
    for _ in 0..2_000 {
        let count = 1 + rng.usize(16);
        let mut s = String::new();
        for _ in 0..count {
            s.push_str(fragments[rng.usize(fragments.len())]);
        }
        let _ = parse_sql(&s);
        let _ = split_sql_statements(&s);
    }
}

#[test]
fn like_matcher_handles_pathological_patterns_without_exponential_backtracking() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE docs (id INTEGER PRIMARY KEY, body TEXT NOT NULL);")
        .unwrap();
    let long_a = format!("{}b", "a".repeat(2000));
    eng.execute(&format!("INSERT INTO docs VALUES (1, '{long_a}');"))
        .unwrap();

    // Pathological pattern with many %a segments ending in non-matching 'c'
    let pat = format!("{}%c", "%a".repeat(60));
    let start = std::time::Instant::now();
    let rows = query_rows(
        &mut eng,
        &format!("SELECT id FROM docs WHERE body LIKE '{pat}';"),
    );
    assert!(rows.is_empty());
    assert!(
        start.elapsed().as_millis() < 500,
        "LIKE matcher must finish in polynomial time, took {:?}",
        start.elapsed()
    );
}

#[test]
fn binary_codec_v2_rejects_truncations_bitflips_nul_bytes_negative_ttl_and_fuzz() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.set_clock_ms(1_700_000_000_000);
    eng.execute("CREATE TABLE p (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL);")
        .unwrap();
    eng.execute(
        "CREATE TABLE c (id INTEGER PRIMARY KEY, pid INTEGER REFERENCES p(id) ON DELETE CASCADE, label TEXT NOT NULL DEFAULT 'ok', score INTEGER CHECK (score >= 0));",
    )
    .unwrap();
    eng.execute("CREATE INDEX idx_c_score ON c (score);")
        .unwrap();
    eng.execute("INSERT INTO p VALUES (1, 'P1');").unwrap();
    eng.execute("INSERT INTO c VALUES (10, 1, 'Alpha', 42);")
        .unwrap();
    eng.execute("KV SET 'tok' 'secret_val' EX 300;").unwrap();

    let v2_bytes = eng.store().snapshot_bytes().to_vec();
    assert_eq!(u16::from_le_bytes([v2_bytes[8], v2_bytes[9]]), 2);

    // 1. Every single byte truncation fails cleanly without panic
    for len in 0..v2_bytes.len() {
        assert_eq!(
            decode_snapshot(&v2_bytes[..len]).unwrap_err().kind,
            ErrorKind::StorageCorrupt,
            "truncation at {len} must fail"
        );
    }

    // 2. Every single byte bit-flip is caught by IEEE CRC32
    for pos in 0..v2_bytes.len() {
        let mut flipped = v2_bytes.clone();
        flipped[pos] ^= 0x01;
        assert_eq!(
            decode_snapshot(&flipped).unwrap_err().kind,
            ErrorKind::StorageCorrupt,
            "bit flip at byte {pos} must be caught"
        );
    }

    // 3. Hand-crafted v1 snapshot with NUL byte inside TEXT cell is rejected as StorageCorrupt
    let mut db = Database::new();
    let mut t = Table::new(TableSchema::new(
        "t",
        vec![
            Column::new("id", DataType::Integer, false, true),
            Column::new("s", DataType::Text, false, false),
        ],
    ));
    t.rows.push(Row::new(vec![
        Value::Integer(1),
        Value::Text("ABCD".to_string()),
    ]));
    db.add_table(t).unwrap();
    let mut v1_nul = encode_snapshot(&db).unwrap();
    let pos = v1_nul.windows(4).position(|w| w == b"ABCD").unwrap();
    v1_nul[pos + 2] = 0x00;
    assert_eq!(
        decode_snapshot(&v1_nul).unwrap_err().kind,
        ErrorKind::StorageCorrupt
    );

    // 4. Hand-crafted v2 snapshot with negative KV expires_at_ms (recomputed valid CRC32!) is rejected
    let mut bad_kv = v2_bytes.clone();
    // expires_at_ms sits right before the 4-byte CRC32 trailer
    let exp_offset = bad_kv.len() - 4 - 8;
    bad_kv[exp_offset..exp_offset + 8].copy_from_slice(&(-5i64).to_le_bytes());
    // Recompute valid IEEE CRC32 so checksum matches and semantic check must catch it
    let body_end = bad_kv.len() - 4;
    let crc = crc32_test(&bad_kv[..body_end]);
    bad_kv[body_end..].copy_from_slice(&crc.to_le_bytes());
    assert_eq!(
        decode_snapshot(&bad_kv).unwrap_err().kind,
        ErrorKind::StorageCorrupt
    );

    // 5. Hand-crafted v2 snapshot with expires_at_ms = i64::MAX must decode and return TTL without overflow/panic
    let mut max_kv = v2_bytes.clone();
    max_kv[exp_offset..exp_offset + 8].copy_from_slice(&i64::MAX.to_le_bytes());
    let crc2 = crc32_test(&max_kv[..body_end]);
    max_kv[body_end..].copy_from_slice(&crc2.to_le_bytes());
    let store_max = MemoryStore::from_bytes(max_kv).unwrap();
    let mut eng_max = Engine::open(store_max).unwrap();
    eng_max.set_clock_ms(0);
    let ttl_rows = query_rows(&mut eng_max, "KV TTL 'tok';");
    assert!(matches!(ttl_rows[0][1], Value::Integer(n) if n > 0));
    let get_rows = query_rows(&mut eng_max, "KV GET 'tok';");
    assert_eq!(get_rows[0][1], Value::Text("secret_val".to_string()));
    let keys_rows = query_rows(&mut eng_max, "KV KEYS;");
    assert_eq!(keys_rows.len(), 1);

    // 6. Bounded binary decoder fuzzing (1,000 mutated buffers; 0 panics)
    let mut rng = Rng(0x1234_5678_9ABC_DEF0u64);
    for _ in 0..1_000 {
        let mut buf = v2_bytes.clone();
        let edits = 1 + rng.usize(6);
        for _ in 0..edits {
            let idx = rng.usize(buf.len());
            buf[idx] = rng.next_u64() as u8;
        }
        let _ = decode_snapshot(&buf);
    }
}

fn crc32_test(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= u32::from(b);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320u32 & mask);
        }
    }
    !crc
}

#[test]
fn join_probe_budget_blocks_cartesian_dos_and_swapped_aliases_resolve() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE a (id INTEGER PRIMARY KEY, v INTEGER NOT NULL);")
        .unwrap();
    eng.execute("CREATE TABLE b (id INTEGER PRIMARY KEY, v INTEGER NOT NULL);")
        .unwrap();
    eng.execute("INSERT INTO a VALUES (1, 10), (2, 20);")
        .unwrap();
    eng.execute("INSERT INTO b VALUES (1, 100), (2, 200);")
        .unwrap();

    // Swapped aliases: table `a` aliased as `b` and table `b` aliased as `a`
    let swapped = query_rows(
        &mut eng,
        "SELECT b.v, a.v FROM a AS b INNER JOIN b AS a ON b.id = a.id ORDER BY b.id ASC;",
    );
    assert_eq!(
        swapped,
        vec![
            vec![Value::Integer(10), Value::Integer(100)],
            vec![Value::Integer(20), Value::Integer(200)],
        ]
    );

    // Non-equi JOIN probe budget stops runaway Cartesian loops cleanly
    eng.execute("CREATE TABLE big (id INTEGER PRIMARY KEY);")
        .unwrap();
    let mut batch = Vec::new();
    for i in 1..=2000 {
        batch.push(format!("({i})"));
    }
    eng.execute(&format!("INSERT INTO big VALUES {};", batch.join(",")))
        .unwrap();
    // 2000 x 2000 = 4,000,000 > MAX_JOIN_PROBES (2,000,000), even when 0 rows match
    let err = eng
        .execute("SELECT x.id FROM big AS x INNER JOIN big AS y ON x.id < -999999;")
        .unwrap_err();
    assert_eq!(err.kind, ErrorKind::LimitExceeded);
}

#[test]
fn secondary_btree_index_matches_full_table_scan_under_randomized_mutations() {
    let mut indexed = Engine::open(MemoryStore::new_empty()).unwrap();
    let mut plain = Engine::open(MemoryStore::new_empty()).unwrap();

    for eng in [&mut indexed, &mut plain] {
        eng.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, score INTEGER, tag TEXT);")
            .unwrap();
    }
    indexed
        .execute("CREATE INDEX idx_items_score ON items (score);")
        .unwrap();
    indexed
        .execute("CREATE INDEX idx_items_tag ON items (tag);")
        .unwrap();

    let mut rng = Rng(0xFEED_FACE_0123_4567u64);
    let tags = ["alpha", "beta", "gamma", "delta", "epsilon"];

    for id in 1..=120i64 {
        let score_sql = if rng.usize(6) == 0 {
            "NULL".to_string()
        } else {
            ((rng.usize(40) as i64) - 10).to_string()
        };
        let tag_sql = if rng.usize(6) == 0 {
            "NULL".to_string()
        } else {
            format!("'{}'", tags[rng.usize(tags.len())])
        };
        let sql = format!("INSERT INTO items VALUES ({id}, {score_sql}, {tag_sql});");
        indexed.execute(&sql).unwrap();
        plain.execute(&sql).unwrap();
    }

    // Randomized updates and deletes
    for _ in 0..40 {
        let id = 1 + (rng.usize(120) as i64);
        if rng.usize(3) == 0 {
            let sql = format!("DELETE FROM items WHERE id = {id};");
            indexed.execute(&sql).unwrap();
            plain.execute(&sql).unwrap();
        } else {
            let score_sql = if rng.usize(5) == 0 {
                "NULL".to_string()
            } else {
                ((rng.usize(40) as i64) - 10).to_string()
            };
            let sql = format!("UPDATE items SET score = {score_sql} WHERE id = {id};");
            indexed.execute(&sql).unwrap();
            plain.execute(&sql).unwrap();
        }
    }

    // Transaction rollback must keep secondary indexes in sync
    for eng in [&mut indexed, &mut plain] {
        eng.execute("BEGIN;").unwrap();
        eng.execute("INSERT INTO items VALUES (999, 777, 'ghost');")
            .unwrap();
        eng.execute("SAVEPOINT sp1;").unwrap();
        eng.execute("DELETE FROM items WHERE score < 0;").unwrap();
        eng.execute("ROLLBACK TO sp1;").unwrap();
        eng.execute("ROLLBACK;").unwrap();
    }

    // Snapshot reload parity
    let bytes = indexed.store().snapshot_bytes().to_vec();
    let mut reopened = Engine::open(MemoryStore::from_bytes(bytes).unwrap()).unwrap();

    let queries = [
        "SELECT id, score, tag FROM items WHERE score = 5 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score < 0 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score <= 10 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score > 15 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score >= 0 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score BETWEEN -5 AND 12 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score BETWEEN 12 AND -5 ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score >= 0 AND tag = 'alpha' ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE tag = 'beta' AND score IS NOT NULL ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score IS NULL ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score IN (-5, 0, 5, 10, NULL) ORDER BY id ASC;",
        "SELECT id, score, tag FROM items WHERE score NOT IN (-5, 0, 5) ORDER BY id ASC;",
    ];
    for q in queries {
        let expected = query_rows(&mut plain, q);
        let actual_live = query_rows(&mut indexed, q);
        let actual_reopened = query_rows(&mut reopened, q);
        assert_eq!(actual_live, expected, "index mismatch (live) on: {q}");
        assert_eq!(
            actual_reopened, expected,
            "index mismatch (reopened) on: {q}"
        );
    }
}

#[test]
fn sum_overflow_and_self_referencing_fk_cycle_are_handled_safely() {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    eng.execute("CREATE TABLE nums (id INTEGER PRIMARY KEY, v INTEGER NOT NULL);")
        .unwrap();
    eng.execute("INSERT INTO nums VALUES (1, 9223372036854775807), (2, 1);")
        .unwrap();
    assert_eq!(
        eng.execute("SELECT SUM(v) FROM nums;").unwrap_err().kind,
        ErrorKind::LimitExceeded
    );

    // Self-referencing FK cycle with ON DELETE CASCADE terminates cleanly without infinite loop
    eng.execute(
        "CREATE TABLE nodes (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES nodes(id) ON DELETE CASCADE);",
    )
    .unwrap();
    eng.execute("INSERT INTO nodes VALUES (1, 1);").unwrap();
    eng.execute("INSERT INTO nodes VALUES (2, 1);").unwrap();
    eng.execute("UPDATE nodes SET parent_id = 2 WHERE id = 1;")
        .unwrap();
    eng.execute("DELETE FROM nodes WHERE id = 1;").unwrap();
    assert!(query_rows(&mut eng, "SELECT id FROM nodes;").is_empty());
}
