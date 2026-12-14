# RustDB

RustDB is a browser-first relational database management system written from scratch in pure Rust. Open [RustDB Web Studio](https://rustdb.vercel.app/playground/) to create databases, execute SQL, manage tables, inspect execution plans, and persist `.rdb` snapshots locally in your browser with zero installation, or run the exact same pure-Rust engine natively via the CLI/REPL and loopback Studio server.

**Live site:** [rustdb.vercel.app](https://rustdb.vercel.app) · [Web Studio (/playground/)](https://rustdb.vercel.app/playground/) · [Documentation](https://rustdb.vercel.app/docs/) · [Benchmarks](https://rustdb.vercel.app/benchmarks/) · [Roadmap](https://rustdb.vercel.app/roadmap/) · [Downloads](https://rustdb.vercel.app/downloads/) · [Support](https://rustdb.vercel.app/support/)

RustDB does **not** use SQLite, MySQL, PostgreSQL, DuckDB, or any external embedded database or storage library underneath. Every SQL query executes inside `crates/engine` (compiled to `wasm32-unknown-unknown` inside a dedicated browser Web Worker on `/playground/`).

## Quick Start (Browser, Zero Install)

1. Open [rustdb.vercel.app/playground/](https://rustdb.vercel.app/playground/) (no DMG, Cargo, Docker, or account required).
2. Click **Create Empty DB** (or **Create Sample DB** for pre-seeded `notes` and `tags` tables).
3. Run SQL (`Ctrl/Cmd + Enter` or **Run Script** for atomic multi-statement execution), click **Explain** for the visual operator pipeline, refresh to confirm IndexedDB persistence, and export portable `.rdb`, `.sql`, `.csv`, or lossless `.json` backups anytime.

## Features

- **Browser-First Web Studio IDE (`site/studio-web/` + `crates/wasm`):** Dedicated ES-module Web Worker executing the compiled pure-Rust `rustdb-engine` (`wasm32-unknown-unknown`), multi-database IndexedDB persistence with single-transaction generation CAS commits, per-DB `navigator.locks` + `BroadcastChannel` multi-tab safety, 1-generation corruption rollback, query cancellation (`Stop`), multi-tab SQL editor with syntax highlighting & capability-driven autocomplete, Create Table Wizard, PK-bound Row Editor, CSV Import/Export (formula-safe), `.rdb` Backup/Restore preview, visual `EXPLAIN` plans, Storage/Trace/Schema/Limits Inspector, dark/light themes, and responsive mobile layout.
- **Pure-Rust SQL Engine (`crates/engine`):** UTF-8 safe lexer, recursive-descent parser, typed AST, strict static types (`INTEGER` 64-bit signed, `TEXT`, `BOOLEAN`, `NULL` with three-valued logic), and candidate-snapshot executor.
- **Supported SQL & KV Capabilities ([capabilities.json](site/data/capabilities.json)):**
  - DDL & Constraints: `CREATE TABLE [IF NOT EXISTS]`, `DROP TABLE [IF EXISTS]`, `ALTER TABLE` (`RENAME TO`, `ADD COLUMN`, `RENAME COLUMN`, `DROP COLUMN`), `PRIMARY KEY`, `NOT NULL`, `UNIQUE`, `DEFAULT`, `CHECK`, and `FOREIGN KEY` (`ON DELETE RESTRICT | CASCADE`, strictly ON by default).
  - Queries & DML: single and multi-row atomic `INSERT`, `SELECT [DISTINCT]`, `AS` aliases, `INNER JOIN` and `LEFT [OUTER] JOIN` (equi-hash join optimization), `COUNT`/`SUM`/`AVG`/`MIN`/`MAX`, `GROUP BY`, `HAVING`, compound `WHERE`, `LIKE [ESCAPE]`, `IN`, `BETWEEN`, `ORDER BY` (`NULLS LAST`), `LIMIT`/`OFFSET`, `UPDATE ... WHERE`, `DELETE ... WHERE`, and `EXPLAIN`.
  - Transactions & Indexes: `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, `ROLLBACK TO`, `RELEASE SAVEPOINT`; automatic O(1) in-memory `PRIMARY KEY` hash index (`PrimaryKeyIndexScan`) + `CREATE [UNIQUE] INDEX` / `DROP INDEX` ordered B-Tree indexes (`SecondaryIndexScan` / `SecondaryIndexRangeScan`).
  - Optional Bounded KV Store: `KV SET 'k' 'v' [EX sec]`, `KV GET`, `KV DEL`, `KV EXISTS`, `KV TTL`, `KV KEYS ['prefix']` with deterministic clock support.
- **Portable Binary Storage (`RUSTDB01` v1 & CRC32 v2):** Preserves `RUSTDB01` v1 byte-for-byte for core schemas and upgrades cleanly to IEEE CRC32-checksummed v2 for extended constraints, secondary indexes, and KV entries across native disk and browser IndexedDB.
- **Reproducible Benchmarks (`benchmarks/`):** Validated native release benchmarks plus real browser WebAssembly benchmarks (`scripts/bench/run-wasm-bench.mjs`, raw JSON in `benchmarks/results/wasm-latest.json`).
- **Competitor Research (`docs/competitor-research.md`):** Documented engineering register analyzing PostgreSQL 17, MySQL 8.4, SQLite 3.37+, Redis 7.4, and browser storage trade-offs.
- **CLI/REPL (`crates/cli`), Loopback Studio (`crates/server`), and macOS App (`packaging/macos/`):** Full native single-file workflows preserved intact.

## Download for macOS

- **Developer Preview.** Choose the Apple Silicon (`arm64`) or Intel (`x86_64`) DMG on [Downloads](https://rustdb.vercel.app/downloads/#developer-preview). Compare its SHA-256 to `SHA256SUMS`, open the DMG, drag `RustDB.app` into Applications, eject the DMG, and launch the installed app. The preview uses ad-hoc signing and has not been notarized by Apple. If macOS cannot verify the developer and you trust the verified download, follow [Apple’s per-app Open Anyway instructions](https://support.apple.com/en-us/102445) if offered. Keep Gatekeeper enabled and stop if macOS reports damage or malware.
- **Official Notarized Release.** This channel awaits Apple Developer ID and notarization credentials. The [maintainer release guide](docs/internal/product-overhaul/RELEASE.md) covers both workflows and the seven required GitHub secrets. Optional contributions toward the $99 Apple Developer Program fee are accepted on [Support RustDB](https://rustdb.vercel.app/support/).

First launch creates `~/Library/Application Support/RustDB/studio.rdb`. The [installation guide](https://rustdb.vercel.app/docs/getting-started/install/#macos-dmg) covers architecture, checksums, and local builds.

## Workbench Screenshots

### Native Workbench (Dark Theme, SQL Editor + Engine Inspector)
![RustDB Native Workbench Dark](docs/screenshots/workbench_sql_dark.png)

### University Records (Linked Enrollments & Enforcement Boundary)
![RustDB University Linked View](docs/screenshots/workbench_university_linked.png)

### Browser WebAssembly Mode (Same Rust Engine + IndexedDB Persistence)
![RustDB WebAssembly Playground](docs/screenshots/workbench_wasm_playground.png)

Additional verified captures: [Light Theme SQL](docs/screenshots/workbench_sql_light.png), [Light Theme University](docs/screenshots/workbench_light_theme.png), [DELETE Confirmation Dialog](docs/screenshots/workbench_confirm_modal.png), and [Mobile 390px Layout](docs/screenshots/workbench_mobile_390.png).

## Repository Structure

```text
rustdb/
├── Cargo.toml                 # Cargo workspace manifest
├── crates/
│   ├── engine/                # Pure-Rust SQL engine, RUSTDB01 codec, NativeFileStore, UniversityService
│   ├── cli/                   # Native CLI and interactive multiline REPL (rustdb-cli)
│   ├── server/                # Local 127.0.0.1 Axum workbench server (rustdb-server)
│   └── wasm/                  # wasm-bindgen adapter for browser playground (rustdb-wasm)
├── web/                       # Static HTML/CSS/ES-module workbench UI + compiled web/wasm/ bundle
├── site/                      # Product site and searchable docs builder -> dist/
├── benchmarks/                # Reproducible release benchmark runner and raw JSON results
├── examples/                  # Sample RustDB scripts (university.rsql, demo.rsql)
├── mysql/                     # Independent MySQL reference DDL, seed, CRUD, JOIN, integrity, DCL scripts
├── scripts/                   # check-release.sh, build-web.sh, and package-release.sh
├── docs/                      # Architecture, ERD, 3NF, storage format, SQL subset, testing, demo, viva
├── .github/workflows/ci.yml   # Automated Linux CI (fmt, test, clippy, rustdoc, wasm32 check, release build)
└── vercel.json                # Static deployment config for the site, docs portal, and /playground/
```

## Prerequisites

- **Rust (stable):** `rustc` and `cargo` (tested with `rustc 1.100.1` on macOS arm64; CI runs on `ubuntu-latest`)
- **Optional (for rebuilding WebAssembly):** `rustup target add wasm32-unknown-unknown` and `wasm-pack`
- **Optional (for independent MySQL reference scripts):** MySQL 8+ / 9+ client and server (tested live with MySQL `26.10.0`)

## Quick Start (Native File Storage)

> **Platform verification note:** Commands below were tested directly on macOS arm64 (zsh) and verified on Ubuntu Linux via `.github/workflows/ci.yml`. Equivalent Windows PowerShell commands follow standard Cargo conventions and were not executed on a Windows host.

### 1. Build and Run Tests

macOS / Linux:
```bash
cargo fmt --all -- --check
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo build --release --workspace
```

Windows (PowerShell):
```powershell
cargo test --workspace
cargo build --release --workspace
```

### 2. CLI and Interactive REPL

Create and seed a local `.rdb` database file, run SQL queries, inspect the binary header, and open the REPL:

```bash
mkdir -p runtime
cargo run -p rustdb-cli -- seed runtime/university.rdb
cargo run -p rustdb-cli -- tables runtime/university.rdb
cargo run -p rustdb-cli -- schema runtime/university.rdb students
cargo run -p rustdb-cli -- exec runtime/university.rdb "SELECT student_id, full_name FROM students WHERE department_id = 1;"
cargo run -p rustdb-cli -- inspect runtime/university.rdb
cargo run -p rustdb-cli -- open runtime/university.rdb
```

Backup and verified restore:
```bash
cargo run -p rustdb-cli -- backup runtime/university.rdb runtime/university.backup.rdb
cargo run -p rustdb-cli -- restore runtime/university.backup.rdb runtime/university.rdb --confirm --safety-backup runtime/pre-restore.rdb
```

### 3. Local Workbench GUI Server (Native `.rdb` Storage)

```bash
cargo run -p rustdb-server -- --db runtime/university.rdb --port 3030 --seed-if-empty
```

Open `http://127.0.0.1:3030` in your browser. The server binds strictly to loopback (`127.0.0.1`), enforces `Host`/`Origin` checks and a per-session `X-RustDB-Token` anti-CSRF header, and persists every mutation directly to `runtime/university.rdb`.

## Supported SQL Subset Summary

| Statement | Supported Syntax | Notes |
|---|---|---|
| `CREATE TABLE` | `CREATE TABLE name (col TYPE [PRIMARY KEY] [NOT NULL], ...);` | Types: `INTEGER`, `TEXT`, `BOOLEAN`; at most one `PRIMARY KEY` |
| `INSERT` | `INSERT INTO name VALUES (...);` or `INSERT INTO name (c1, c2) VALUES (...);` | Strict arity, type, `NOT NULL`, and `PRIMARY KEY` checks |
| `SELECT` | `SELECT * \| c1, c2 FROM name [WHERE expr] [ORDER BY col [ASC\|DESC], ...] [LIMIT n] [OFFSET n];` | Supports `AND`, `OR`, `NOT`, parentheses, `IS [NOT] NULL`, `=`, `!=`, `<>`, `<`, `<=`, `>`, `>=`; uses O(1) `PrimaryKeyIndexScan` for PK equality |
| `EXPLAIN` | `EXPLAIN <statement>;` | Returns actual execution operators (`PrimaryKeyIndexScan` vs `SeqScan`, `Filter`, `Sort`, `LimitOffset`, `Project`) without mutating state |
| `UPDATE` | `UPDATE name SET c1 = lit, ... WHERE expr;` | `WHERE` required; atomic multi-row PK validation before commit |
| `DELETE` | `DELETE FROM name WHERE expr;` | `WHERE` required; GUI shows confirmation dialog |

See [docs/sql-subset.md](docs/sql-subset.md) for the complete grammar, operator rules, NULL behavior, and bounded resource limits.

## Native Storage vs. Browser WebAssembly Playground

| Dimension | Native RustDB (`rustdb-cli` / `rustdb-server`) | Browser Playground (`crates/wasm` + `dist/`) |
|---|---|---|
| SQL & Query Engine | Pure-Rust `rustdb-engine` compiled natively | Exact same pure-Rust `rustdb-engine` compiled to `wasm32-unknown-unknown` |
| Binary Format | Original `RUSTDB01` v1 snapshot format | Identical `RUSTDB01` v1 snapshot bytes (`.rdb` import/export compatible) |
| Persistence | Local OS filesystem (`NativeFileStore`, temp file + `sync_all` + atomic `rename` + OS file lock) | Browser-local IndexedDB (persists across reloads in the same browser profile/origin; isolated per user) |
| Primary Use | Primary local single-file SQL database CLI, embedded crate, and Studio | Zero-install browser evaluation and `.rdb` inspection |

Build and serve the static WebAssembly playground locally:
```bash
npm ci
./scripts/build-web.sh
python3 -m http.server 4173 --bind 127.0.0.1 -d dist
# Open http://127.0.0.1:4173
```

The [RustDB site](https://rustdb.vercel.app) deploys from `main` using `vercel.json` and `scripts/build-web.sh --prebuilt-ok`. The [browser playground](https://rustdb.vercel.app/playground/) runs the compiled engine and stores its database in IndexedDB.

## Independent MySQL Reference Implementation

The `mysql/` directory contains standalone MySQL scripts implementing the same university domain for side-by-side comparison (`01_schema.sql` through `07_cleanup.sql`), including engine-enforced `FOREIGN KEY ... ON DELETE RESTRICT ON UPDATE RESTRICT`, `UNIQUE`, `CHECK`, multi-table `INNER JOIN`, and real DCL (`GRANT SELECT` / `REVOKE SELECT`). RustDB never connects to MySQL at runtime. See [mysql/README.md](mysql/README.md) and [docs/mysql-comparison.md](docs/mysql-comparison.md).

## Support RustDB

RustDB is free and MIT-licensed. If you want to support independent development, visit [rustdb.vercel.app/support/](https://rustdb.vercel.app/support/) to contribute directly in **USDT** across five supported networks (BNB Smart Chain BEP20, Plasma XPL, TRON TRC20, Solana SPL, and Optimism OP).

- **Initial fundraising goal:** 150 USDT ($99 for Apple Developer Program membership to help publish signed and notarized macOS installers after release checks, plus up to $51 for a dedicated domain and other project expenses).
- **Policy and verification:** See [docs/fundraising.md](docs/fundraising.md) and [`site/data/donations.json`](site/data/donations.json). Donations are optional and never gate access to RustDB, its downloads, or documentation.

## Documentation Index

- [Fundraising & Transparency](docs/fundraising.md)

- [Architecture Overview](docs/architecture.md)
- [Supported SQL Subset](docs/sql-subset.md)
- [Binary Storage Format (`RUSTDB01`) and Hex Walkthrough](docs/storage-format.md)
- [Entity-Relationship Diagram & Data Dictionary](docs/erd.md)
- [Normalization Analysis (1NF to 3NF)](docs/normalization.md)
- [RustDB vs. MySQL Reference Comparison](docs/mysql-comparison.md)
- [Testing and Verification Report (T01-T24)](docs/testing-report.md)
- [Live Demonstration Guide](docs/demo.md)
- [Viva Preparation Guide (50 Q&As)](docs/viva.md)
- [Progress Log](docs/PROGRESS.md) | [Design Decisions](docs/DECISIONS.md) | [Requirements Traceability](docs/TRACEABILITY.md) | [Blockers](docs/BLOCKERS.md)
