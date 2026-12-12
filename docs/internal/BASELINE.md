# RustDB Engineering Baseline Audit (P0)

- **Audit Date:** 2026-12-12
- **Baseline Commit:** `7444afc` on `main` (`https://github.com/AlleyNawaz/RustDB.git`)
- **Workspace Version:** `0.1.0` (Rust edition `2024`, Cargo resolver `2`, MIT declared in `Cargo.toml`)
- **Host Environment:** macOS arm64 (Apple Silicon)
- **Verified Toolchains:** `rustc 1.100.1`, `cargo 1.100.1`, `wasm-pack 0.15.1`, `node v26.13.1`
- **CI Target:** Ubuntu Linux (`ubuntu-latest`) via `.github/workflows/ci.yml`
- **Live Public Demo Verified at Baseline:** `https://rustdb.vercel.app` (deployment `dpl_BVZGh8ahF5XwURbjUM9j1GioW3U7`, HTTP `200`, `0` console/page errors, `362,020`-byte compiled `rustdb_wasm_bg.wasm`)

## 1. Workspace & Crate Inventory

| Crate | Path | Type | Direct External Crates | Role |
|---|---|---|---|---|
| `rustdb-engine` | `crates/engine` | Library | `serde` (`tempfile` dev-only) | Lexer, parser, AST, validator, executor, `RUSTDB01` codec, `NativeFileStore`, `MemoryStore`, `UniversityService` |
| `rustdb-cli` | `crates/cli` | Binary | `rustdb-engine` (`tempfile` dev-only) | Native CLI commands (`create`, `seed`, `open`, `exec`, `script`, `tables`, `schema`, `inspect`, `backup`, `restore`) and interactive REPL |
| `rustdb-server` | `crates/server` | Lib + Bin | `axum`, `tokio`, `serde`, `serde_json` (`tower`, `http-body-util`, `tempfile` dev-only) | Loopback (`127.0.0.1`) workbench HTTP API + static UI server with `Host`/`Origin` and `X-RustDB-Token` anti-CSRF checks |
| `rustdb-wasm` | `crates/wasm` | `cdylib` + `rlib` | `wasm-bindgen`, `serde`, `serde_json` | Compiles `rustdb-engine` unchanged to `wasm32-unknown-unknown` for browser sandbox mode |

Zero external database engines or embedded storage libraries (no SQLite, MySQL, PostgreSQL, Redis, DuckDB, RocksDB, sled, or LMDB) are present in `Cargo.toml` or `Cargo.lock`.

## 2. Baseline Verification Results (Commit `7444afc`)

| Command | Result | Duration / Notes |
|---|---|---|
| `cargo fmt --all -- --check` | Pass (exit 0) | Clean formatting across all 4 crates |
| `cargo test --workspace` | Pass (exit 0) | 32 automated Rust test functions passing (21 engine unit, 4 matrix, 2 university service, 3 CLI/restart, 1 server API, 1 WASM parity); 0 failed, 0 ignored |
| `cargo clippy --workspace --all-targets -- -D warnings` | Pass (exit 0) | 0 warnings |
| `cargo build --release --workspace` | Pass (exit 0) | Optimized native binaries compiled cleanly |
| `cargo doc --workspace --no-deps` | Pass (exit 0) | 0 rustdoc warnings across all 4 crates |
| `node --check web/transport.js && node --check web/app.js` | Pass (exit 0) | Valid ES module syntax |
| `scripts/check-release.sh` | Pass (exit 0) | All 5 release verification gates passed |

## 3. On-Disk Storage & Persistence Baseline

- **Binary Format:** `RUSTDB01` v1 (`crates/engine/src/codec.rs`). Fixed 20-byte header (`8B` magic `52 55 53 54 44 42 30 31`, `2B` LE version `1`, `2B` LE flags `0`, `8B` LE exact payload byte length) followed by deterministic `BTreeMap`-ordered table schemas and length-prefixed rows.
- **Seeded Reference Size:** `2,013` bytes (`20` header + `1,993` payload) for the 4-table synthetic university dataset (`4` departments, `8` students, `6` courses, `10` enrollments).
- **Mutation & Locking Semantics (`crates/engine/src/storage.rs`):** Every mutating statement clones an in-memory candidate `Database`, validates all schema and table invariants on the candidate, writes the complete snapshot to a new sibling temp file (`OpenOptions::create_new(true)`), calls `flush()` and `sync_all()`, atomically calls `rename()` over the target `.rdb` file while holding an OS advisory lock on a sibling `.lock` file, and syncs the parent directory. In-memory state is updated only after `store.save()` returns `Ok`.
- **Honest Durability Boundary:** Verified for clean separate-OS-process restarts, every-byte truncation resilience, and simulated write failpoints (`FailBeforeWrite`, `FailBeforeRename`, `FailAfterRenameSync`). Whole-snapshot rewrite is NOT a write-ahead log (WAL) and has NOT been tested against physical power-cut hardware fault injection.

## 4. Baseline Gaps Identified for Developer Preview Evolution

1. **Public Product Website & Docs Portal:** Currently `https://rustdb.vercel.app` serves the raw workbench directly at `/` with no editorial landing page, no searchable multi-page documentation portal, no `/benchmarks/` methodology/results page, and no `/downloads/`, `/changelog/`, or `/roadmap/` routes.
2. **CLI Developer Ergonomics:** Missing `--version` / `-V`, missing non-destructive `doctor` diagnostics subcommand, and flat exit code (`1` for all failures rather than structured exit codes for usage vs SQL vs storage errors).
3. **SQL & Query Capabilities:** Baseline supports single-predicate `WHERE` only (no compound `AND`/`OR`/`NOT`/parentheses), no `ORDER BY`, no `LIMIT`/`OFFSET`, no `EXPLAIN` plan output, and linear `O(N)` full table scans for all lookups including primary-key point reads.
4. **Reproducible Benchmarks:** No reproducible benchmark harness or published raw baseline measurements exist yet.
