# RustDB benchmark result schema v1 (`rustdb-bench-result/v1`)

This document defines the JSON that `crates/engine/examples/bench_harness.rs` writes for each run, and the rules `scripts/bench/validate.mjs` enforces. The website reads only the derived `benchmarks/results/summary.json` (`rustdb-bench-summary/v1`), which `scripts/bench/summarize.mjs` builds from a run that has passed validation.

## Layout on disk

```text
benchmarks/results/runs/<run_id>/
  results.json                               one document per run (this schema)
  samples/<workload_id>/rep-<k>.txt          raw per-operation latencies, one file per repetition
benchmarks/results/summary.json              derived website summary (rustdb-bench-summary/v1)
benchmarks/results/latest/                   legacy pre-v1 run at 5c46859 (different format, not validated)
benchmarks/fixtures/synthetic-minimal/       synthetic test fixture ("synthetic": true), tests only
```

`run_id` is `<UTC yyyymmddThhmmssZ>-<12-char commit>` with a `-smoke` suffix for smoke runs. Every raw artifact path in `results.json` is relative to the directory that contains it.

## General rules

| Rule | Detail |
|---|---|
| Units are explicit | Unit-bearing fields carry the unit in their name (`wall_seconds`, `throughput_ops_per_second`, `latency_us`, `*_bytes`), and each workload has a `units` object that must equal `{latency: "microseconds", raw_samples: "nanoseconds", throughput: "operations_per_second", wall_time: "seconds", bytes: "bytes"}`. |
| Unavailable means `null` plus a reason | A field may be `null` only if a sibling `<field>_null_reason` string explains why. A `<field>_null_reason` next to a non-null value (for example `0`) is rejected, so a placeholder can never stand in for a missing measurement. Arrays may not contain `null`. |
| Finite numbers only | `NaN` and `Infinity` are rejected. They are not valid JSON, so a file containing them fails to parse. |
| Counts add up | `successful_ops + failed_ops + timeout_ops == attempted_ops`. Every count is a non-negative integer. |
| Errors never count as throughput | `throughput_ops_per_second = successful_ops / wall_seconds`. Failed or wrong-result operations are counted in `failed_ops` and left out of the samples. With zero successful operations, throughput is `null`. |
| No synthetic or smoke data in production | `synthetic: true` (fixtures) and `smoke: true` (tiny op counts) documents are rejected unless the validator is called with `allowSynthetic` / `allowSmoke`. |
| Publication minimum | An `included` workload needs at least 5 measured repetitions, all correctness checks passing, and zero failed or timed-out operations. |

## Top level

| Field | Type | Meaning |
|---|---|---|
| `schema_version` | string | `"rustdb-bench-result/v1"` |
| `synthetic` | bool | `true` only for test fixtures |
| `smoke` | bool | `true` when run with `BENCH_SMOKE=1` (op counts divided by 100, clamped to 3..20) |
| `run_id` | string | see above |
| `measured_at`, `finished_at` | ISO-8601 UTC | wall-clock start and end of the run |
| `run_wall_seconds` | number | total harness runtime, setup included |
| `provenance` | object | below |
| `environment` | object | below |
| `methodology` | object | below |
| `config_paths` | array of `{path, sha256}` | harness, `benchmarks/run.sh`, `Cargo.toml`, `Cargo.lock`, `crates/engine/Cargo.toml`, with content digests at run time |
| `raw_artifact_paths` | object | base directory and glob of the raw sample files |
| `excluded_workloads` | array of ids | must list exactly the workloads with `status: "excluded"` |
| `workloads` | array | below |

## `provenance`

| Field | Meaning |
|---|---|
| `source_commit` | full `git rev-parse HEAD` |
| `source_dirty` | `true` if `git status --porcelain --untracked-files=all` is non-empty |
| `source_dirty_path_count`, `source_dirty_paths` | the dirty paths (first 100) |
| `engine_build_inputs_dirty`, `engine_build_inputs_dirty_paths` | dirty paths under `crates/engine/**` (the harness excluded), `Cargo.toml`, `Cargo.lock`, `rust-toolchain*`. If `true`, the measured engine is not the committed engine, and the validator rejects the run in production mode. |
| `harness_path`, `harness_commit`, `harness_dirty`, `harness_sha256` | last commit that touched the harness, whether it has uncommitted edits, and the SHA-256 of the exact file that was built |
| `engine_name`, `engine_version` | `rustdb-engine`, crate version |
| `executable_path`, `executable_digest` | the binary that ran and `{algorithm: "sha256", value}` of its bytes, computed in-process |
| `build_profile`, `debug_assertions` | `release` / `false` for publishable runs |
| `workspace_profile_overrides_present` | whether the root `Cargo.toml` has a `[profile.*]` section. If not, Cargo's release defaults apply. |
| `toolchain` | `rustc -vV` (version, commit hash, host, LLVM) and `cargo --version`, read from `PATH` at run time. `benchmarks/run.sh` builds and runs in one step with the same toolchain. |

## `environment`

| Field | Meaning |
|---|---|
| `os_name`, `os_version`, `os_build`, `kernel` | `sw_vers` and `uname -srv` on macOS; `/etc/os-release` on Linux |
| `cpu_model`, `architecture` | `machdep.cpu.brand_string` (or `/proc/cpuinfo`), target arch |
| `logical_cores`, `physical_cores`, `performance_cores`, `efficiency_cores` | `hw.*` sysctls. The core-type split is macOS only; elsewhere it is null with a reason. |
| `ram_bytes` | `hw.memsize` / `MemTotal` |
| `load_average_at_start`, `load_average_at_end` | `vm.loadavg` / `/proc/loadavg` |
| `power_source` | first line of `pmset -g batt` (macOS) |
| `thermal_state_at_start`, `thermal_state_at_end` | `pmset -g therm`, or null with the error if it cannot be read |
| `storage` | temp directory used for `.rdb` files, `df` device, mount point, available bytes, capacity used %, filesystem type and flags from `mount`. `device_model` is null with a reason because the physical device is not queried. |
| `timer` | `std::time::Instant` and the observed minimum non-zero back-to-back delta (the effective timer resolution) |
| `environment_notes` | free-text limitations: developer machine, background load not controlled, no core pinning, page cache not purged |

## `methodology`

| Field | Meaning |
|---|---|
| `execution_mode` / `transport` | `embedded` / `in-process` (Rust API calls in the harness process; no network or IPC) |
| `connection_count` / `concurrency` | 1 / 1 |
| `load_generation` | `{model: "closed-loop", clients: 1, think_time_ns: 0, coordinated_omission}`. In a closed loop the next operation starts only when the previous one returns, so the percentiles describe service time, not response time under a fixed offered load. |
| `repetitions_per_workload`, `minimum_repetitions_for_publication` | 5 / 5 |
| `workload_order`, `execution_order` | Rotation: repetition `r` starts the workload list at offset `r mod N`, so slow drift (thermal, background load) is spread across workloads instead of hitting whichever runs last. `execution_order` records the actual sequence. |
| `warmup_policy` | Every measured repetition is immediately preceded by its own warmup operations of the same workload. Warmup results are verified but not recorded. |
| `timeout_policy` | No per-operation deadline, so `timeout_ops` is always 0. The harness never abandons an operation. |
| `failure_policy`, `acceptance_policy` | see General rules |
| `percentile_method` | Nearest-rank on raw nanosecond samples: `rank = ceil(p/100 * N)`, value `sorted[rank-1]`. Reported in microseconds with 3 decimals, which is exact at nanosecond precision. No interpolation. |
| `throughput_method` | `successful_ops / wall_seconds` |
| `aggregation_method` | Median and min/max across repetitions of each per-repetition value. Percentiles are never averaged. Pooled percentiles over all samples are reported separately. |
| `latency_unit`, `raw_sample_unit` | `microseconds`, `nanoseconds` |
| `dataset_seed` | seed of the 64-bit LCG used for key sequences |

## `workloads[]`

| Field | Meaning |
|---|---|
| `workload_id`, `title` | e.g. `B02-indexed` |
| `status` | `included` or `excluded` |
| `exclusion_reason` | present only when excluded |
| `workload_definition` | `operation` (exact API path), `sql_template`, `sql_example` (literal first statement), `key_distribution`, `expected_plan_first_operator` (or null with a reason) |
| `dataset` | `dataset_seed`, `description`, `rows`, `row_shape` (schema and the formula for row values), `key_value_sizes`, `indexes` |
| `storage_backend` | `MemoryStore` or `NativeFileStore` |
| `execution_mode`, `transport`, `connection_count`, `concurrency`, `batch_size` | `embedded`, `in-process`, 1, 1, 1 |
| `durability` | what survives a crash when the operation returns |
| `sync_policy` | which sync calls run per operation |
| `transaction_boundaries` | one autocommit statement per operation |
| `isolation` | null with a reason: one connection, one statement at a time, so no concurrent transactions are exercised |
| `cache_state` | warm/cold and what is resident |
| `warmup` | `{definition, ops_per_repetition}` |
| `measurement` | `{definition, ops_per_repetition, per_op_verification}`. The definition states what the per-op timer covers and what the wall timer covers. |
| `units` | see General rules |
| `correctness` | `{passed, checks: [{scope, name, passed, detail}]}`. Setup checks cover the seeded data (verified value by value) and the `EXPLAIN` plan. Per-repetition checks require every op's result to be verified and failed ops to be 0. Post-repetition checks read back inserted rows and, for disk, reopen the file and compare every persisted row. |
| `repetitions[]` | below |
| `aggregate` | Included only: `{method, repetitions, throughput_ops_per_second, latency_p50_us, latency_p95_us, latency_p99_us}`, each `{median, min, max, n}`, plus `pooled_latency_us {method, sample_count, p50, p95, p99}`. For excluded workloads it is `null` with `aggregate_null_reason`. |

### `repetitions[]`

| Field | Meaning |
|---|---|
| `repetition_index` | 0..n-1 |
| `sequence_position` | position of this workload within the repetition's rotated order |
| `warmup_ops`, `warmup_failed_ops` | warmup operations run just before this repetition |
| `attempted_ops`, `successful_ops`, `failed_ops`, `timeout_ops` | counts. Successful means the call returned `Ok` **and** the result passed verification. |
| `wall_ns`, `wall_seconds` | measured-loop wall time |
| `throughput_ops_per_second` | `successful_ops / wall_seconds` (3 decimals) |
| `latency_us` | `{min, p50, p95, p99, max}` of this repetition's samples (nearest-rank) |
| `sample_count` | equals `successful_ops` |
| `raw_samples` | `{path, format, unit: "nanoseconds", count, sha256}`. One unsigned integer per line, in execution order, successful operations only. |
| `resources` | `cpu_time_seconds`, `peak_rss_bytes` and `device_bytes_written` are null with reasons (not sampled). `logical_snapshot_bytes_written_total` / `_per_op` apply to durable inserts: the sum of the `.rdb` file size right after each commit, because each commit rewrites the whole snapshot. This excludes temp-file metadata, directory sync and filesystem or device write amplification. `logical_bytes_read_per_op` (reopen) is the file size read by each open; with a warm page cache it is not device I/O. For other workloads these fields are null with reasons. |
| `failure_examples` | up to 5 failure messages |

## What the validator checks

`validateResults(doc, {baseDir, allowSynthetic = false, allowSmoke = false})` returns `{ok, errors, warnings}`. The CLI exits 1 on any error.

- Schema version, booleans `synthetic`/`smoke`, timestamps.
- Provenance: 40-hex `source_commit` and `harness_commit`, dirty flags, engine name and version, SHA-256 executable digest, `rustc`. In production mode it also rejects non-release builds and dirty engine build inputs. A dirty working tree or harness is reported as a warning, because the exact harness file is pinned by `harness_sha256` and the engine inputs are checked separately.
- Environment: OS version, CPU, arch, positive `logical_cores`/`ram_bytes`, storage object, non-empty notes.
- Methodology: units, nearest-rank method, load-generation model with the coordinated-omission note.
- Per workload: required definitions, units, correctness consistency (a failed check means `passed: false` and the workload must be excluded with `aggregate: null`), and at least 5 repetitions when included.
- Per repetition: count arithmetic, `wall_ns`/`wall_seconds` agreement, throughput equal to `successful_ops / wall` within 0.01%, ordered percentiles, `sample_count == successful_ops`.
- Raw artifacts: each path must be relative and inside the run directory, the file must exist, its SHA-256 must match, every line must be an integer, and the count must match. Percentiles and min/max are **recomputed from the raw samples** and must match. The aggregate median/min/max and pooled percentiles are recomputed too.
- Generic: no NaN/Infinity, no unexplained `null`, no value placed next to a `_null_reason`.

## Summary (`rustdb-bench-summary/v1`)

`summarize.mjs` validates in production mode first and refuses to write anything for invalid input. It writes:

- `generated_from`: results path and SHA-256.
- `run`: provenance and environment essentials.
- `methodology`.
- `comparisons.external_engines: []`, with a note that no comparison was run.
- Per workload: definition, durability, sync policy, cache state, dataset, correctness summary, sample counts and raw file links (repo-relative), plus `metrics[]`. Each metric is `{key, label, unit, direction: "higher_is_better" | "lower_is_better", per_repetition, median, min, max, spread_pct_of_median, high_variance, method}`. A metric is flagged high variance when `(max - min) / median > 10%`. `pooled_latency_us` is listed separately.
- Excluded workloads get `metrics: null` with a reason.
