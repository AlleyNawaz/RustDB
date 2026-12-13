# RustDB benchmarks

This directory holds the benchmark harness, its versioned result schema, the recorded runs, and the tooling that validates and summarizes them. Everything here measures **RustDB alone**, embedded in a Rust process, on one developer machine.

| Path | What it is |
|---|---|
| [`run.sh`](run.sh) | Builds the harness in release mode, runs it, and validates the output |
| [`../crates/engine/examples/bench_harness.rs`](../crates/engine/examples/bench_harness.rs) | The harness (no dependencies beyond the engine and `tempfile`) |
| [`schema/result-v1.md`](schema/result-v1.md) | Result schema `rustdb-bench-result/v1` and every validation rule |
| `results/runs/<run_id>/` | One directory per recorded run: `results.json` plus raw per-operation latency samples |
| `results/summary.json` | Website summary derived from one validated run (`rustdb-bench-summary/v1`) |
| `results/latest/` | **Legacy.** The earlier run at commit `5c46859` (Apple M1) in the pre-v1 format (`manifest.json`, `metrics.json`, `correctness.json`). Its `median_p99_us` is the median of per-run p99 values, not a pooled p99. It is kept as historical evidence, is not validated by the v1 tooling, and is never written by `run.sh`. |
| `fixtures/synthetic-minimal/` | An obviously synthetic fixture (`"synthetic": true`, round numbers) used only by the validator tests. Never publish it. |
| [`../scripts/bench/`](../scripts/bench/) | `validate.mjs`, `summarize.mjs`, `validate.test.mjs` (Node, zero dependencies) |

## What is measured

All workloads call the Rust API in-process (`execution_mode: embedded`, `transport: in-process`) from one thread, closed-loop, one operation at a time. Every workload runs 5 measured repetitions. The workload order rotates each repetition, and each repetition is preceded by its own warmup.

| ID | Operation | Storage and durability | Per repetition |
|---|---|---|---|
| `B02-indexed` | `SELECT id, label, score FROM items WHERE id = k` (`PrimaryKeyIndexScan`) | `MemoryStore`, read-only | 10,000 lookups over 1,000 rows, keys uniform from a seeded LCG |
| `B02-seqscan` | `SELECT … WHERE score = 7k` (non-indexed, `SeqScan` of 1,000 rows) | `MemoryStore`, read-only | 10,000 lookups |
| `B09-ordered` | `… WHERE active = TRUE AND score >= 3500 ORDER BY score DESC LIMIT 20` | `MemoryStore`, read-only | 2,000 queries |
| `B04-insert-memory` | single-row PK `INSERT` into a fresh, empty table | `MemoryStore`, **not durable** | 500 inserts (table grows 0 → 500 rows) |
| `B04-insert-disk` | single-row PK `INSERT`, each its own durable commit | `NativeFileStore`: whole-snapshot temp file, `sync_all`, rename, parent-dir sync | 100 inserts (table grows 0 → 100 rows) |
| `B14-reopen` | `NativeFileStore::open` + `Engine::open` of a 1,000-row file | read-only, **warm** OS page cache | 200 reopens |

Each `results.json` records the exact SQL, dataset shape, indexes, durability, sync policy, cache state, warmup, timer scope, every repetition's counts and nearest-rank p50/p95/p99, a SHA-256-pinned raw sample file per repetition, and full provenance: commit, dirty flags, harness digest, executable digest, toolchain, OS, CPU, RAM and storage.

Before any number is accepted, the harness checks correctness:

- The seeded data is verified value by value.
- The `EXPLAIN` plan is the expected one.
- Every measured operation's result is checked: exact row values, `rows_scanned`, `affected_rows`.
- Inserted rows are read back after each repetition.
- Durable inserts are verified by reopening the file and comparing every row.

Failed operations are counted and never contribute to throughput. If any check fails, the workload is marked `excluded`, its aggregate is `null`, and the harness exits with status 2.

## What is not measured

- **No cross-engine comparisons.** No other database (SQLite, PostgreSQL, MySQL, Redis, …) has been run, and none is claimed. A fair comparison needs the same operation semantics (SQL parsing included or excluded, the same verification), the same durability (RustDB's durable path rewrites the whole snapshot with a full sync per commit), the same transport (embedded vs client/server), and the same hardware, measured in the same session. Until such a run exists, the website shows RustDB-only numbers.
- No concurrency, multi-statement transactions, joins, large datasets, cold-cache reads, or open-loop (fixed arrival rate) latency. Closed-loop percentiles measure service time and hide queueing (coordinated omission).
- CPU time, memory (RSS) and device-level I/O are not sampled. Those fields are `null` with a reason. For durable inserts the harness reports *logical* snapshot bytes written per commit (the file size after each commit), not device writes.

## Reproduce

From the repository root, with the stable Rust toolchain and Node 20 or later:

```bash
./benchmarks/run.sh                                  # release build, run, validate -> benchmarks/results/runs/<run_id>/
node scripts/bench/validate.mjs --latest             # validate the newest run (production mode)
node scripts/bench/summarize.mjs                     # newest run -> benchmarks/results/summary.json
node --test scripts/bench/                           # validator tests (also validate every committed run)
```

To summarize a specific run instead, pass its path: `node scripts/bench/summarize.mjs benchmarks/results/runs/<run_id>/results.json`.

For clean provenance, commit the harness and engine first, then run the benchmark. The validator rejects runs where engine build inputs (`crates/engine/**` apart from the harness, `Cargo.toml`, `Cargo.lock`) differ from the recorded commit. It accepts other dirty files, such as site or docs edits, with a warning, and the harness file is pinned by `harness_sha256`.

### Smoke mode

`BENCH_SMOKE=1 ./benchmarks/run.sh` runs every workload with op counts divided by 100 (clamped to 3–20). It writes to `benchmarks/results/smoke/` (git-ignored) and marks the result `"smoke": true`. The validator rejects smoke results unless `--allow-smoke` is passed. CI can use this to check that the harness runs and the schema validates without producing numbers anyone could publish.

## Validation

`scripts/bench/validate.mjs` (CLI and `validateResults(doc, {baseDir, allowSynthetic, allowSmoke})`) rejects:

- missing provenance;
- NaN or Infinity;
- negative counts, or counts that don't add up;
- throughput that doesn't equal `successful_ops / wall_seconds`;
- wrong or missing units;
- placeholders (such as `0`) where a value is unavailable and must be `null` with a reason;
- broken, escaping or tampered raw artifact paths (it checks each file's SHA-256 and recomputes every percentile and aggregate from the raw samples);
- included workloads with failed checks or fewer than 5 repetitions;
- synthetic or smoke data, unless explicitly allowed.

The complete list is in [`schema/result-v1.md`](schema/result-v1.md).

## Environment limitations

The recorded runs come from a developer laptop (Apple M1, 8 GB, macOS), not a benchmark lab:

- Background load is not controlled. Load averages at start and end are recorded.
- Thermal state could not be read (`pmset -g therm` returned error `0xe00002bc` in the session that produced the recorded run), so it is recorded as `null` with the error.
- Threads are not pinned to performance or efficiency cores.
- The OS page cache is not purged.
- The boot volume was 96% full during the recorded run.

Back-to-back runs on the same machine can differ by much more than the within-run min/max range. Compare numbers only within one run, and read the per-repetition range alongside the median.

## Why shared CI timing is not authoritative

Hosted CI runners are shared virtual machines. The CPU model, neighbour load, frequency scaling and storage (often network-backed, with different `fsync` behaviour) change from job to job and are not under our control. Timings from CI can therefore show that the harness works and that correctness holds, which is what smoke mode is for, but they cannot serve as performance evidence or catch regressions reliably. Publishable numbers come only from a full release-mode run on recorded hardware that passes `validate.mjs` in production mode.
