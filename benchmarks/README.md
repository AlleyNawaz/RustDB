# RustDB Reproducible Benchmark Harness

This directory holds the reproducible benchmark methodology, runner script, and raw measurement artifacts for RustDB (`rustdb-engine`).

## Publication Policy

- Every published number comes from running `crates/engine/examples/bench_harness.rs` in `--release` mode on the recorded Git commit and hardware.
- Ephemeral in-memory workloads (`MemoryStore`) and atomic disk-persisted workloads (`NativeFileStore` with `sync_all` + `rename` + parent dir sync) are always reported separately and never collapsed into a single ranking.
- Unimplemented workloads (joins, concurrent MVCC transactions, KV mode, remote network wire protocol) are reported explicitly as `Unsupported` or `Not tested` rather than emulated outside the engine.
- Unfavorable numbers (such as whole-snapshot disk write amplification in `B04-insert-disk`) are published openly alongside wins (such as `PrimaryKeyIndexScan` vs `SeqScan` in `B02`).

## Workloads Implemented

| ID | Workload | Mode & Durability | Dataset | Repeats |
|---|---|---|---|---|
| `B02-indexed` | Embedded PK point lookup (`WHERE id = k`) | Embedded `MemoryStore` (read-only, in-memory PK hash index) | 1,000 rows (`items`), 2,000 lookups/repeat | 5 repeats + warmup |
| `B02-seqscan` | Embedded non-indexed lookup (`WHERE score = v`) | Embedded `MemoryStore` (read-only, full linear `SeqScan`) | 1,000 rows (`items`), 2,000 lookups/repeat | 5 repeats + warmup |
| `B09-ordered` | Filtered scan + `ORDER BY DESC LIMIT 20` | Embedded `MemoryStore` (read-only, compound `WHERE` + sort) | 1,000 rows (`items`), 200 queries/repeat | 5 repeats + warmup |
| `B04-insert-memory` | Single-row PK `INSERT` (ephemeral) | Embedded `MemoryStore` (memory-only, no disk I/O) | 500 inserts/repeat | 5 repeats + warmup |
| `B04-insert-disk` | Single-row PK `INSERT` (atomic `.rdb` snapshot) | Embedded `NativeFileStore` (`create_new` + `sync_all` + `rename` + dir sync) | 50 inserts/repeat in isolated temp dir | 5 repeats + warmup |
| `B14-reopen` | Open `.rdb` + decode `RUSTDB01` + rebuild PK index | Embedded `NativeFileStore` (warm OS page cache reopen) | 1,000-row `.rdb` file, 25 reopens/repeat | 5 repeats + warmup |

## How to Reproduce

Run from the repository root with a stable Rust toolchain:

```bash
./benchmarks/run.sh
```

Outputs written to `benchmarks/results/latest/`:
- `manifest.json`: Git commit, UTC timestamp, `rustc` version, OS/arch, CPU/RAM, seed, dataset parameters
- `metrics.json`: Per-repeat and median throughput (`ops/sec`), `p50`/`p95`/`p99` latency (`us`), dataset bytes, and durability label
- `correctness.json`: Post-run row count, spot-check value, and `EXPLAIN` plan assertions
