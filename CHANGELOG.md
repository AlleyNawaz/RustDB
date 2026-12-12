# Changelog

All notable changes to RustDB are documented in this file based on actual verified Git commits. RustDB is currently a **Developer Preview**; SQL extensions and internal APIs may evolve between minor preview releases while `RUSTDB01` v1 reader compatibility is preserved.

## [0.2.0-dev] - 2026-12-12 (Developer Preview Upgrade)

### Verified Highlights
- **Engine SQL & In-Memory PK Hash Index (`crates/engine`):** Added O(1) `PrimaryKeyIndexScan` (`HashMap<Value, usize>` rebuilt on reopen), compound `WHERE` (`AND`, `OR`, `NOT`, parentheses, SQL 3-valued `NULL`, `MAX_PREDICATE_DEPTH = 32`), `ORDER BY` (`NULLS LAST`), `LIMIT`/`OFFSET`, and real `EXPLAIN` execution plans while keeping 100% `RUSTDB01` v1 file compatibility (`36` passing automated Rust test suites).
- **Developer CLI & Server UX (`crates/cli`, `crates/server`):** Added `--version`/`-V`, read-only `rustdb-cli doctor [db_path]`, structured exit codes (`0`/`2`/`3`/`4`), and `--seed-if-empty` alias.
- **Reproducible Benchmarks (`benchmarks/`):** Added seeded release benchmark harness (`crates/engine/examples/bench_harness.rs`, `./benchmarks/run.sh`) capturing `467,167 ops/s` PK hash lookups vs `112,108 ops/s` `SeqScan` (`4.17x` speedup) and publishing honest whole-snapshot atomic disk insert throughput (`111.6 ops/s`) alongside raw JSON artifacts (`benchmarks/results/latest/`).
- **Editorial Site, 32-Page Docs Portal & Integrated Playground (`site/`):** Added zero-dependency static site builder producing `/`, `/docs/` (32 source-verified pages + live `/` full-text search), `/benchmarks/`, `/downloads/`, `/studio/`, `/roadmap/`, `/changelog/`, `/404.html`, and `/playground/` (`405,640`-byte / `396 KB` pure-Rust WebAssembly bundle) under strict CSP headers (`0` inline styles/scripts).
- **Governance & Packaging:** Added MIT `LICENSE`, `ROADMAP.md`, `SECURITY.md`, `CONTRIBUTING.md`, `THIRD_PARTY_NOTICES.md`, `scripts/package-release.sh` (SHA-256 native release archive), and expanded CI + release checks.

## [0.1.0] - 2026-12-12 (Initial Developer Preview)

### Verified Highlights
- **Core Pure-Rust Engine (`crates/engine`):** Implemented UTF-8 lexer, recursive-descent parser, typed AST, strict schema/type/constraint validator, and candidate-snapshot executor (`CREATE TABLE`, `INSERT`, `SELECT`, `UPDATE`, `DELETE`, `WHERE`, `INTEGER`/`TEXT`/`BOOLEAN`/`NULL`, `PRIMARY KEY`, `NOT NULL`).
- **Original Binary Storage (`RUSTDB01` v1):** Added deterministic little-endian binary codec (`codec.rs`) and atomic `NativeFileStore` (`create_new` temp file, `flush`, `sync_all`, atomic `rename`, parent directory sync, OS `.lock`), verified with golden bytes, every-byte truncation tests, write-fault injection, and separate-process restart tests.
- **Native CLI & REPL (`crates/cli`):** Added `create`, `seed`, `open` (multiline REPL with `.tables`, `.schema`, `.inspect`, `.backup`, `.help`, `.exit`), `exec`, `script`, `tables`, `schema`, `inspect`, `backup`, and validated `restore --confirm`.
- **Loopback Workbench (`crates/server` + `web/`):** Added local `127.0.0.1` Axum workbench server with `Host`/`Origin` validation, `X-RustDB-Token` anti-CSRF protection, schema explorer, XSS-safe results grid, lossless 64-bit integer display, dark/light themes, and live Engine Inspector.
- **WebAssembly Browser Sandbox (`crates/wasm`):** Compiled the exact same `rustdb-engine` crate to `wasm32-unknown-unknown` (`362,020` bytes) with browser-local IndexedDB persistence and `.rdb` backup export/import, verified live at `https://rustdb.vercel.app` (commits `d9f3784`, `7444afc`).
- **University Records Demo & Independent MySQL Reference:** Added `UniversityService` synthetic 4-table demo and 7 standalone MySQL reference scripts (`mysql/01_schema.sql`..`07_cleanup.sql`) verified live on MySQL `26.10.0`.
- **CI & Verification:** Added GitHub Actions workflow (`.github/workflows/ci.yml`), 32 automated Rust test suites, zero warnings under `rustfmt` and `clippy -D warnings` (native + `wasm32`).
