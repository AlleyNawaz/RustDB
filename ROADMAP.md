# RustDB Roadmap

RustDB follows an evidence-first maturity model: features appear under **Now** only when implemented and tested on the current branch. No target dates are promised without maintainer approval.

## Now (Verified in Developer Preview)

- **Pure-Rust SQL Engine (`crates/engine`):** UTF-8 lexer, recursive-descent parser, typed AST, strict schema/type/constraint validator, and candidate-snapshot executor.
- **SQL Subset:** `CREATE TABLE`, `INSERT INTO`, `SELECT`, `UPDATE`, `DELETE`, `INTEGER` (`i64`), `TEXT`, `BOOLEAN`, `NULL`, `PRIMARY KEY`, and `NOT NULL`.
- **Original Binary Persistence (`RUSTDB01` v1):** Deterministic little-endian snapshots with 20-byte header, bounded decoding, temp-file `create_new` + `flush` + `sync_all` + atomic `rename` + OS `.lock`, every-byte truncation tests, write-fault injection, and verified backup/restore.
- **Native CLI & REPL (`crates/cli`):** Non-interactive commands (`create`, `seed`, `exec`, `script`, `tables`, `schema`, `inspect`, `backup`, `restore --confirm`) and interactive multiline REPL.
- **Loopback Workbench (`crates/server` + `web/`):** Local `127.0.0.1` Axum server with `Host`/`Origin` and `X-RustDB-Token` anti-CSRF guards, schema explorer, XSS-safe results grid, lossless 64-bit integer display, dark/light themes, and live Engine Inspector.
- **WebAssembly Browser Sandbox (`crates/wasm`):** Exact same pure-Rust engine compiled to `wasm32-unknown-unknown` (`362 KB`) with browser-local IndexedDB persistence and `.rdb` export/import compatibility.
- **Independent MySQL Reference (`mysql/`):** Standalone DDL, seed, CRUD, multi-table `JOIN`, integrity checks, and `GRANT`/`REVOKE` DCL scripts verified on MySQL `26.10.0`.

## Next (Active Developer Preview Milestones)

- **Public Product Website & Searchable Docs Portal:** Editorial landing page (`/`), full multi-page documentation portal (`/docs/`), compatibility matrix, `/playground/`, `/benchmarks/`, `/downloads/`, `/changelog/`, and `/roadmap/`.
- **CLI Ergonomics (`P2`):** `--version`, structured exit codes (`0` OK, `2` CLI usage, `3` SQL/constraint error, `4` storage/I/O error), and read-only `rustdb-cli doctor` environment and file health diagnostics.
- **Relational Query Upgrades (`P4`):**
  - In-memory primary-key hash lookup index (rebuilt on open, verified against full scan).
  - Compound `WHERE` (`AND`, `OR`, `NOT`, parentheses with bounded depth) and explicit `IS NULL` / `IS NOT NULL` three-valued logic.
  - `ORDER BY col [ASC|DESC]`, `LIMIT n`, `OFFSET m`, and real `EXPLAIN` plan inspection (`PrimaryKeyIndexScan` vs `SeqScan`).
- **Reproducible Benchmark Harness (`P5`):** Deterministic release benchmark runner measuring actual embedded point reads (indexed vs full scan), writes (memory vs atomic disk), full scan, and reopen latency with published raw JSON manifests and honest limitations.

## Later (Proposed Long-Term Evolution)

- **Page-Based Storage & WAL (`P3/P4`):** Fixed-size slotted pages, bounded buffer pool, CRC32 checksummed write-ahead log (WAL), and explicit crash-recovery checkpoints.
- **On-Disk B+ Tree Indexes & Multi-Row Joins:** Persistent range-ordered B+ tree indexes, `INNER`/`LEFT JOIN`, aggregates (`COUNT`, `SUM`, `AVG`, `MIN`, `MAX`), `GROUP BY`/`HAVING`, and engine-enforced `FOREIGN KEY` / `UNIQUE` / `CHECK`.
- **Explicit Transactions & Concurrency:** `BEGIN`/`COMMIT`/`ROLLBACK` state machine, documented isolation levels, and MVCC or single-writer snapshot readers.
- **Hardened Server & Parameterized Queries:** Bind parameters, password-based authentication, real server-side RBAC, TLS reverse-proxy operations guide, and typed Rust/TypeScript/Python client SDKs.
- **Optional Key-Value Mode (`P6`):** Separate explicit `GET`/`SET`/`DEL`/`EXISTS`/TTL command family with documented memory accounting and independent benchmarks.
