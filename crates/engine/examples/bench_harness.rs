use rustdb_engine::{Engine, MemoryStore, NativeFileStore, QueryResult, StorageBackend, Value};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tempfile::tempdir;

const SEED: u64 = 2026_1212;
const REPEATS: usize = 5;
const DATASET_ROWS: i64 = 1_000;

struct Lcg(u64);

impl Lcg {
    fn new(seed: u64) -> Self {
        Self(seed)
    }
    fn next_u64(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0
    }
    fn range_i64(&mut self, low: i64, high_inclusive: i64) -> i64 {
        let span = (high_inclusive - low + 1) as u64;
        low + (self.next_u64() % span) as i64
    }
}

struct RepeatMeasurement {
    ops: usize,
    elapsed_ms: f64,
    ops_per_sec: f64,
    p50_us: f64,
    p95_us: f64,
    p99_us: f64,
}

struct WorkloadMetric {
    id: &'static str,
    name: &'static str,
    transport: &'static str,
    durability: &'static str,
    plan_operator: &'static str,
    dataset_rows: usize,
    snapshot_bytes: usize,
    ops_per_repeat: usize,
    repeats: Vec<RepeatMeasurement>,
    median_ops_per_sec: f64,
    median_p50_us: f64,
    median_p95_us: f64,
    median_p99_us: f64,
}

struct CorrectnessEntry {
    id: &'static str,
    passed: bool,
    detail: String,
}

fn percentile(sorted_us: &[f64], p: f64) -> f64 {
    if sorted_us.is_empty() {
        return 0.0;
    }
    let idx = ((sorted_us.len() - 1) as f64 * p).round() as usize;
    sorted_us[idx.min(sorted_us.len() - 1)]
}

fn median_f64(values: &[f64]) -> f64 {
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.total_cmp(b));
    let mid = v.len() / 2;
    if v.len() % 2 == 1 {
        v[mid]
    } else {
        (v[mid - 1] + v[mid]) * 0.5
    }
}

#[allow(clippy::too_many_arguments)]
fn summarize_workload(
    id: &'static str,
    name: &'static str,
    transport: &'static str,
    durability: &'static str,
    plan_operator: &'static str,
    dataset_rows: usize,
    snapshot_bytes: usize,
    ops_per_repeat: usize,
    repeats: Vec<RepeatMeasurement>,
) -> WorkloadMetric {
    let ops_vals: Vec<f64> = repeats.iter().map(|r| r.ops_per_sec).collect();
    let p50_vals: Vec<f64> = repeats.iter().map(|r| r.p50_us).collect();
    let p95_vals: Vec<f64> = repeats.iter().map(|r| r.p95_us).collect();
    let p99_vals: Vec<f64> = repeats.iter().map(|r| r.p99_us).collect();
    WorkloadMetric {
        id,
        name,
        transport,
        durability,
        plan_operator,
        dataset_rows,
        snapshot_bytes,
        ops_per_repeat,
        median_ops_per_sec: median_f64(&ops_vals),
        median_p50_us: median_f64(&p50_vals),
        median_p95_us: median_f64(&p95_vals),
        median_p99_us: median_f64(&p99_vals),
        repeats,
    }
}

fn build_seeded_memory_engine(rows: i64) -> Engine<MemoryStore> {
    let mut engine = Engine::open(MemoryStore::new_empty()).expect("open memory store");
    engine
        .execute("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL, score INTEGER NOT NULL, active BOOLEAN NOT NULL);")
        .expect("create items");
    for i in 1..=rows {
        let score = i * 7;
        let active = if i % 2 == 0 { "TRUE" } else { "FALSE" };
        let sql = format!(
            "INSERT INTO items VALUES ({i}, 'item_{i:04}_payload_fixed_32b', {score}, {active});"
        );
        engine.execute(&sql).expect("seed insert");
    }
    engine
}

fn build_seeded_disk_file(path: &Path, rows: i64) -> usize {
    let mem = build_seeded_memory_engine(rows);
    let mut store = NativeFileStore::create(path).expect("create disk file");
    store.save(mem.database()).expect("save seeded snapshot");
    store.file_size().expect("file size") as usize
}

fn run_b02_indexed(
    engine: &mut Engine<MemoryStore>,
    snapshot_bytes: usize,
) -> (WorkloadMetric, CorrectnessEntry) {
    let ops = 2_000usize;
    let mut rng = Lcg::new(SEED);
    let queries: Vec<String> = (0..ops)
        .map(|_| {
            let k = rng.range_i64(1, DATASET_ROWS);
            format!("SELECT id, label, score FROM items WHERE id = {k};")
        })
        .collect();

    // Verify EXPLAIN uses PrimaryKeyIndexScan
    let exp = engine
        .execute("EXPLAIN SELECT id, label, score FROM items WHERE id = 500;")
        .expect("explain b02 indexed");
    let first_op = match exp {
        QueryResult::Select { rows, .. } => rows[0][1].display_text(),
        _ => String::new(),
    };

    // Warmup
    for q in queries.iter().take(200) {
        let _ = engine.execute(q).expect("warmup");
    }

    let mut repeats = Vec::with_capacity(REPEATS);
    let mut verified_count = 0usize;
    let mut max_scanned = 0usize;
    for _ in 0..REPEATS {
        let mut lats = Vec::with_capacity(ops);
        let t_all = Instant::now();
        for q in &queries {
            let t0 = Instant::now();
            let res = engine.execute(q).expect("b02 indexed query");
            lats.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
            if let QueryResult::Select {
                rows, rows_scanned, ..
            } = res
            {
                if rows.len() == 1 {
                    verified_count += 1;
                }
                max_scanned = max_scanned.max(rows_scanned);
            }
        }
        let elapsed_s = t_all.elapsed().as_secs_f64();
        lats.sort_by(|a, b| a.total_cmp(b));
        repeats.push(RepeatMeasurement {
            ops,
            elapsed_ms: elapsed_s * 1_000.0,
            ops_per_sec: (ops as f64) / elapsed_s,
            p50_us: percentile(&lats, 0.50),
            p95_us: percentile(&lats, 0.95),
            p99_us: percentile(&lats, 0.99),
        });
    }

    let passed =
        first_op == "PrimaryKeyIndexScan" && verified_count == ops * REPEATS && max_scanned == 1;
    let metric = summarize_workload(
        "B02-indexed",
        "Embedded PK point lookup (in-memory hash index)",
        "Embedded Rust API",
        "Read-only (in-memory PK index)",
        "PrimaryKeyIndexScan",
        DATASET_ROWS as usize,
        snapshot_bytes,
        ops,
        repeats,
    );
    let corr = CorrectnessEntry {
        id: "B02-indexed",
        passed,
        detail: format!(
            "plan={first_op}, matched={verified_count}/{}, max_rows_scanned={max_scanned}",
            ops * REPEATS
        ),
    };
    (metric, corr)
}

fn run_b02_seqscan(
    engine: &mut Engine<MemoryStore>,
    snapshot_bytes: usize,
) -> (WorkloadMetric, CorrectnessEntry) {
    let ops = 2_000usize;
    let mut rng = Lcg::new(SEED);
    let queries: Vec<String> = (0..ops)
        .map(|_| {
            let k = rng.range_i64(1, DATASET_ROWS);
            let score = k * 7;
            format!("SELECT id, label, score FROM items WHERE score = {score};")
        })
        .collect();

    let exp = engine
        .execute("EXPLAIN SELECT id, label, score FROM items WHERE score = 3500;")
        .expect("explain b02 seqscan");
    let first_op = match exp {
        QueryResult::Select { rows, .. } => rows[0][1].display_text(),
        _ => String::new(),
    };

    for q in queries.iter().take(100) {
        let _ = engine.execute(q).expect("warmup");
    }

    let mut repeats = Vec::with_capacity(REPEATS);
    let mut verified_count = 0usize;
    let mut min_scanned = usize::MAX;
    for _ in 0..REPEATS {
        let mut lats = Vec::with_capacity(ops);
        let t_all = Instant::now();
        for q in &queries {
            let t0 = Instant::now();
            let res = engine.execute(q).expect("b02 seqscan query");
            lats.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
            if let QueryResult::Select {
                rows, rows_scanned, ..
            } = res
            {
                if rows.len() == 1 {
                    verified_count += 1;
                }
                min_scanned = min_scanned.min(rows_scanned);
            }
        }
        let elapsed_s = t_all.elapsed().as_secs_f64();
        lats.sort_by(|a, b| a.total_cmp(b));
        repeats.push(RepeatMeasurement {
            ops,
            elapsed_ms: elapsed_s * 1_000.0,
            ops_per_sec: (ops as f64) / elapsed_s,
            p50_us: percentile(&lats, 0.50),
            p95_us: percentile(&lats, 0.95),
            p99_us: percentile(&lats, 0.99),
        });
    }

    let passed = first_op == "SeqScan"
        && verified_count == ops * REPEATS
        && min_scanned == DATASET_ROWS as usize;
    let metric = summarize_workload(
        "B02-seqscan",
        "Embedded non-indexed point lookup (full SeqScan)",
        "Embedded Rust API",
        "Read-only (linear table scan)",
        "SeqScan + Filter",
        DATASET_ROWS as usize,
        snapshot_bytes,
        ops,
        repeats,
    );
    let corr = CorrectnessEntry {
        id: "B02-seqscan",
        passed,
        detail: format!(
            "plan={first_op}, matched={verified_count}/{}, min_rows_scanned={min_scanned}",
            ops * REPEATS
        ),
    };
    (metric, corr)
}

fn run_b09_ordered(
    engine: &mut Engine<MemoryStore>,
    snapshot_bytes: usize,
) -> (WorkloadMetric, CorrectnessEntry) {
    let ops = 300usize;
    let query = "SELECT id, label, score FROM items WHERE active = TRUE AND score >= 3500 ORDER BY score DESC LIMIT 20;";

    for _ in 0..20 {
        let _ = engine.execute(query).expect("warmup");
    }

    let mut repeats = Vec::with_capacity(REPEATS);
    let mut top_score_ok = true;
    for _ in 0..REPEATS {
        let mut lats = Vec::with_capacity(ops);
        let t_all = Instant::now();
        for _ in 0..ops {
            let t0 = Instant::now();
            let res = engine.execute(query).expect("b09 query");
            lats.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
            if let QueryResult::Select { rows, .. } = res
                && (rows.len() != 20 || rows[0][2] != Value::Integer(7_000))
            {
                top_score_ok = false;
            }
        }
        let elapsed_s = t_all.elapsed().as_secs_f64();
        lats.sort_by(|a, b| a.total_cmp(b));
        repeats.push(RepeatMeasurement {
            ops,
            elapsed_ms: elapsed_s * 1_000.0,
            ops_per_sec: (ops as f64) / elapsed_s,
            p50_us: percentile(&lats, 0.50),
            p95_us: percentile(&lats, 0.95),
            p99_us: percentile(&lats, 0.99),
        });
    }

    let metric = summarize_workload(
        "B09-ordered",
        "Filtered scan + compound WHERE + ORDER BY DESC LIMIT 20",
        "Embedded Rust API",
        "Read-only (linear scan + in-memory sort)",
        "SeqScan + Filter + Sort + LimitOffset",
        DATASET_ROWS as usize,
        snapshot_bytes,
        ops,
        repeats,
    );
    let corr = CorrectnessEntry {
        id: "B09-ordered",
        passed: top_score_ok,
        detail: format!("returned_20_and_top_score_7000={top_score_ok}"),
    };
    (metric, corr)
}

fn run_b04_insert_memory() -> (WorkloadMetric, CorrectnessEntry) {
    let ops = 500usize;
    let queries: Vec<String> = (1..=ops as i64)
        .map(|i| {
            format!(
                "INSERT INTO bench_ins VALUES ({i}, 'row_{i:04}_payload_32_bytes_pad', {});",
                i * 3
            )
        })
        .collect();

    // Warmup
    {
        let mut eng = Engine::open(MemoryStore::new_empty()).expect("open");
        eng.execute("CREATE TABLE bench_ins (id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL);").unwrap();
        for q in queries.iter().take(50) {
            eng.execute(q).unwrap();
        }
    }

    let mut repeats = Vec::with_capacity(REPEATS);
    let mut final_rows_ok = true;
    let mut last_bytes = 0usize;
    for _ in 0..REPEATS {
        let mut eng = Engine::open(MemoryStore::new_empty()).expect("open");
        eng.execute("CREATE TABLE bench_ins (id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL);").unwrap();
        let mut lats = Vec::with_capacity(ops);
        let t_all = Instant::now();
        for q in &queries {
            let t0 = Instant::now();
            eng.execute(q).expect("mem insert");
            lats.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
        }
        let elapsed_s = t_all.elapsed().as_secs_f64();
        lats.sort_by(|a, b| a.total_cmp(b));
        repeats.push(RepeatMeasurement {
            ops,
            elapsed_ms: elapsed_s * 1_000.0,
            ops_per_sec: (ops as f64) / elapsed_s,
            p50_us: percentile(&lats, 0.50),
            p95_us: percentile(&lats, 0.95),
            p99_us: percentile(&lats, 0.99),
        });
        if let QueryResult::Select { rows, .. } = eng.execute("SELECT id FROM bench_ins;").unwrap()
            && rows.len() != ops
        {
            final_rows_ok = false;
        }
        last_bytes = eng.inspect_storage().map(|i| i.total_bytes).unwrap_or(0);
    }

    let metric = summarize_workload(
        "B04-insert-memory",
        "Single-row PK INSERT (ephemeral MemoryStore)",
        "Embedded Rust API",
        "Ephemeral memory-only (no disk fsync)",
        "CandidateSnapshot + O(1) PK check",
        ops,
        last_bytes,
        ops,
        repeats,
    );
    let corr = CorrectnessEntry {
        id: "B04-insert-memory",
        passed: final_rows_ok,
        detail: format!("verified_{ops}_rows_each_repeat={final_rows_ok}"),
    };
    (metric, corr)
}

fn run_b04_insert_disk() -> (WorkloadMetric, CorrectnessEntry) {
    let ops = 50usize;
    let queries: Vec<String> = (1..=ops as i64)
        .map(|i| {
            format!(
                "INSERT INTO disk_ins VALUES ({i}, 'row_{i:04}_payload_32_bytes_pad', {});",
                i * 3
            )
        })
        .collect();

    let dir = tempdir().expect("tempdir");
    // Warmup
    {
        let warm_path = dir.path().join("warm.rdb");
        let store = NativeFileStore::create(&warm_path).unwrap();
        let mut eng = Engine::open(store).unwrap();
        eng.execute("CREATE TABLE disk_ins (id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL);").unwrap();
        for q in queries.iter().take(5) {
            eng.execute(q).unwrap();
        }
    }

    let mut repeats = Vec::with_capacity(REPEATS);
    let mut reopen_ok = true;
    let mut last_bytes = 0usize;
    for r in 0..REPEATS {
        let db_path = dir.path().join(format!("disk_r{r}.rdb"));
        let store = NativeFileStore::create(&db_path).unwrap();
        let mut eng = Engine::open(store).unwrap();
        eng.execute("CREATE TABLE disk_ins (id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL);").unwrap();
        let mut lats = Vec::with_capacity(ops);
        let t_all = Instant::now();
        for q in &queries {
            let t0 = Instant::now();
            eng.execute(q).expect("disk insert");
            lats.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
        }
        let elapsed_s = t_all.elapsed().as_secs_f64();
        lats.sort_by(|a, b| a.total_cmp(b));
        repeats.push(RepeatMeasurement {
            ops,
            elapsed_ms: elapsed_s * 1_000.0,
            ops_per_sec: (ops as f64) / elapsed_s,
            p50_us: percentile(&lats, 0.50),
            p95_us: percentile(&lats, 0.95),
            p99_us: percentile(&lats, 0.99),
        });
        drop(eng);
        // Reopen and validate exact persisted row count
        let reopened = Engine::open(NativeFileStore::open(&db_path).unwrap()).unwrap();
        if reopened
            .database()
            .get_table("disk_ins")
            .map(|t| t.rows.len())
            != Some(ops)
        {
            reopen_ok = false;
        }
        last_bytes = reopened.store().file_size().unwrap_or(0) as usize;
    }

    let metric = summarize_workload(
        "B04-insert-disk",
        "Single-row PK INSERT (atomic whole-snapshot .rdb + sync_all)",
        "Embedded Rust API",
        "Atomic temp file + sync_all + rename + dir sync",
        "CandidateSnapshot + AtomicSnapshotPersist",
        ops,
        last_bytes,
        ops,
        repeats,
    );
    let corr = CorrectnessEntry {
        id: "B04-insert-disk",
        passed: reopen_ok,
        detail: format!(
            "reopened_exact_{ops}_rows_each_repeat={reopen_ok}, final_bytes={last_bytes}"
        ),
    };
    (metric, corr)
}

fn run_b14_reopen(disk_path: &Path, snapshot_bytes: usize) -> (WorkloadMetric, CorrectnessEntry) {
    let ops = 25usize;
    // Warmup
    for _ in 0..3 {
        let _ = Engine::open(NativeFileStore::open(disk_path).unwrap()).unwrap();
    }

    let mut repeats = Vec::with_capacity(REPEATS);
    let mut rows_ok = true;
    for _ in 0..REPEATS {
        let mut lats = Vec::with_capacity(ops);
        let t_all = Instant::now();
        for _ in 0..ops {
            let t0 = Instant::now();
            let eng = Engine::open(NativeFileStore::open(disk_path).unwrap()).unwrap();
            lats.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
            if eng.database().get_table("items").map(|t| t.rows.len())
                != Some(DATASET_ROWS as usize)
            {
                rows_ok = false;
            }
        }
        let elapsed_s = t_all.elapsed().as_secs_f64();
        lats.sort_by(|a, b| a.total_cmp(b));
        repeats.push(RepeatMeasurement {
            ops,
            elapsed_ms: elapsed_s * 1_000.0,
            ops_per_sec: (ops as f64) / elapsed_s,
            p50_us: percentile(&lats, 0.50),
            p95_us: percentile(&lats, 0.95),
            p99_us: percentile(&lats, 0.99),
        });
    }

    let metric = summarize_workload(
        "B14-reopen",
        "Database reopen (decode 1,000-row RUSTDB01 + rebuild PK index)",
        "Embedded Rust API",
        "Read-only file decode (warm OS page cache)",
        "decode_snapshot + rebuild_pk_index",
        DATASET_ROWS as usize,
        snapshot_bytes,
        ops,
        repeats,
    );
    let corr = CorrectnessEntry {
        id: "B14-reopen",
        passed: rows_ok,
        detail: format!(
            "decoded_exact_{DATASET_ROWS}_rows_each_repeat={rows_ok}, file_bytes={snapshot_bytes}"
        ),
    };
    (metric, corr)
}

fn cmd_stdout(program: &str, args: &[&str]) -> String {
    Command::new(program)
        .args(args)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out
}

fn main() {
    let out_dir = env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("benchmarks/results/latest"));
    fs::create_dir_all(&out_dir).expect("create output directory");

    let git_commit = cmd_stdout("git", &["rev-parse", "--short", "HEAD"]);
    let rustc_version = cmd_stdout("rustc", &["--version"]);
    let cpu_brand = if cfg!(target_os = "macos") {
        cmd_stdout("sysctl", &["-n", "machdep.cpu.brand_string"])
    } else {
        "linux-host".to_string()
    };
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let utc_epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    println!(
        "Running RustDB release benchmarks (seed={SEED}, repeats={REPEATS}, rows={DATASET_ROWS})..."
    );

    let mut mem_engine = build_seeded_memory_engine(DATASET_ROWS);
    let disk_dir = tempdir().expect("disk tempdir");
    let disk_1k_path = disk_dir.path().join("items_1000.rdb");
    let snapshot_bytes = build_seeded_disk_file(&disk_1k_path, DATASET_ROWS);

    let (m_b02_idx, c_b02_idx) = run_b02_indexed(&mut mem_engine, snapshot_bytes);
    let (m_b02_seq, c_b02_seq) = run_b02_seqscan(&mut mem_engine, snapshot_bytes);
    let (m_b09, c_b09) = run_b09_ordered(&mut mem_engine, snapshot_bytes);
    let (m_b04_mem, c_b04_mem) = run_b04_insert_memory();
    let (m_b04_disk, c_b04_disk) = run_b04_insert_disk();
    let (m_b14, c_b14) = run_b14_reopen(&disk_1k_path, snapshot_bytes);

    let metrics = [m_b02_idx, m_b02_seq, m_b09, m_b04_mem, m_b04_disk, m_b14];
    let checks = [c_b02_idx, c_b02_seq, c_b09, c_b04_mem, c_b04_disk, c_b14];

    for m in &metrics {
        println!(
            "  {:<18} | median {:>10.1} ops/s | p50 {:>8.2} us | p95 {:>8.2} us | p99 {:>8.2} us",
            m.id, m.median_ops_per_sec, m.median_p50_us, m.median_p95_us, m.median_p99_us
        );
    }

    let all_passed = checks.iter().all(|c| c.passed);
    assert!(all_passed, "Benchmark correctness validation failed!");

    let manifest_json = format!(
        "{{\n  \"engine\": \"rustdb-engine\",\n  \"version\": \"{}\",\n  \"git_commit\": \"{}\",\n  \"rustc_version\": \"{}\",\n  \"build_profile\": \"release\",\n  \"os\": \"{}\",\n  \"arch\": \"{}\",\n  \"cpu\": \"{}\",\n  \"logical_cores\": {},\n  \"unix_timestamp_utc\": {},\n  \"seed\": {},\n  \"repeats\": {},\n  \"dataset_rows\": {},\n  \"snapshot_bytes_1000_rows\": {},\n  \"comparators_executed\": [],\n  \"notes\": \"Measured locally in release mode; external comparators (PostgreSQL/MySQL/SQLite/Redis) are not claimed without matched hardware runs.\"\n}}\n",
        env!("CARGO_PKG_VERSION"),
        json_escape(&git_commit),
        json_escape(&rustc_version),
        env::consts::OS,
        env::consts::ARCH,
        json_escape(&cpu_brand),
        cpu_cores,
        utc_epoch,
        SEED,
        REPEATS,
        DATASET_ROWS,
        snapshot_bytes
    );

    let mut metrics_items = Vec::new();
    for m in &metrics {
        let rep_json: Vec<String> = m
            .repeats
            .iter()
            .map(|r| {
                format!(
                    "{{\"ops\":{},\"elapsed_ms\":{:.3},\"ops_per_sec\":{:.2},\"p50_us\":{:.2},\"p95_us\":{:.2},\"p99_us\":{:.2}}}",
                    r.ops, r.elapsed_ms, r.ops_per_sec, r.p50_us, r.p95_us, r.p99_us
                )
            })
            .collect();
        metrics_items.push(format!(
            "    {{\n      \"id\": \"{}\",\n      \"name\": \"{}\",\n      \"transport\": \"{}\",\n      \"durability\": \"{}\",\n      \"plan_operator\": \"{}\",\n      \"dataset_rows\": {},\n      \"snapshot_bytes\": {},\n      \"ops_per_repeat\": {},\n      \"median_ops_per_sec\": {:.2},\n      \"median_p50_us\": {:.2},\n      \"median_p95_us\": {:.2},\n      \"median_p99_us\": {:.2},\n      \"repeats\": [{}]\n    }}",
            m.id,
            json_escape(m.name),
            json_escape(m.transport),
            json_escape(m.durability),
            json_escape(m.plan_operator),
            m.dataset_rows,
            m.snapshot_bytes,
            m.ops_per_repeat,
            m.median_ops_per_sec,
            m.median_p50_us,
            m.median_p95_us,
            m.median_p99_us,
            rep_json.join(",")
        ));
    }
    let metrics_json = format!(
        "{{\n  \"workloads\": [\n{}\n  ]\n}}\n",
        metrics_items.join(",\n")
    );

    let check_items: Vec<String> = checks
        .iter()
        .map(|c| {
            format!(
                "    {{\"id\": \"{}\", \"passed\": {}, \"detail\": \"{}\"}}",
                c.id,
                c.passed,
                json_escape(&c.detail)
            )
        })
        .collect();
    let correctness_json = format!(
        "{{\n  \"all_passed\": {},\n  \"checks\": [\n{}\n  ]\n}}\n",
        all_passed,
        check_items.join(",\n")
    );

    fs::write(out_dir.join("manifest.json"), manifest_json).expect("write manifest.json");
    fs::write(out_dir.join("metrics.json"), metrics_json).expect("write metrics.json");
    fs::write(out_dir.join("correctness.json"), correctness_json).expect("write correctness.json");
    println!("Wrote benchmark artifacts to {}", out_dir.display());
}
