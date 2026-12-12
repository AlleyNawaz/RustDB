# Changelog

All notable changes to RustDB are documented in this file based on actual verified Git commits. RustDB is currently a **Developer Preview**; SQL extensions and internal APIs may evolve between minor preview releases while `RUSTDB01` v1 reader compatibility is preserved.

## [Unreleased] - Developer Preview (`v0.2.0-dev`)

### Planned & In-Progress (Branch `feat/developer-preview-v0.2`)
- Public editorial product homepage (`/`), searchable documentation portal (`/docs/`), compatibility matrix, `/benchmarks/`, `/downloads/`, `/changelog/`, `/roadmap/`, and integrated `/playground/`.
- CLI `--version`, structured exit codes, and read-only `doctor` diagnostic subcommand.
- In-memory primary-key lookup index, compound `WHERE` (`AND`/`OR`/`NOT`/parentheses), `ORDER BY`, `LIMIT`/`OFFSET`, and real `EXPLAIN` plan inspection.
- Reproducible native Rust benchmark harness (`benchmarks/`) with raw JSON manifests and published results.

## [0.1.0] - 2026-12-12 (Initial Developer Preview)

### Verified Highlights
- **Core Pure-Rust Engine (`crates/engine`):** Implemented UTF-8 lexer, recursive-descent parser, typed AST, strict schema/type/constraint validator, and candidate-snapshot executor (`CREATE TABLE`, `INSERT`, `SELECT`, `UPDATE`, `DELETE`, `WHERE`, `INTEGER`/`TEXT`/`BOOLEAN`/`NULL`, `PRIMARY KEY`, `NOT NULL`).
- **Original Binary Storage (`RUSTDB01` v1):** Added deterministic little-endian binary codec (`codec.rs`) and atomic `NativeFileStore` (`create_new` temp file, `flush`, `sync_all`, atomic `rename`, parent directory sync, OS `.lock`), verified with golden bytes, every-byte truncation tests, write-fault injection, and separate-process restart tests.
- **Native CLI & REPL (`crates/cli`):** Added `create`, `seed`, `open` (multiline REPL with `.tables`, `.schema`, `.inspect`, `.backup`, `.help`, `.exit`), `exec`, `script`, `tables`, `schema`, `inspect`, `backup`, and validated `restore --confirm`.
- **Loopback Workbench (`crates/server` + `web/`):** Added local `127.0.0.1` Axum workbench server with `Host`/`Origin` validation, `X-RustDB-Token` anti-CSRF protection, schema explorer, XSS-safe results grid, lossless 64-bit integer display, dark/light themes, and live Engine Inspector.
- **WebAssembly Browser Sandbox (`crates/wasm`):** Compiled the exact same `rustdb-engine` crate to `wasm32-unknown-unknown` (`362,020` bytes) with browser-local IndexedDB persistence and `.rdb` backup export/import, verified live at `https://rustdb.vercel.app` (commits `d9f3784`, `7444afc`).
- **University Records Demo & Independent MySQL Reference:** Added `UniversityService` synthetic 4-table demo and 7 standalone MySQL reference scripts (`mysql/01_schema.sql`..`07_cleanup.sql`) verified live on MySQL `26.10.0`.
- **CI & Verification:** Added GitHub Actions workflow (`.github/workflows/ci.yml`), 32 automated Rust test suites, zero warnings under `rustfmt` and `clippy -D warnings` (native + `wasm32`).
