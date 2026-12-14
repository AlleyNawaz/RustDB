# Changelog

RustDB is a developer preview. Dates below identify development milestones. See [GitHub Releases](https://github.com/AlleyNawaz/RustDB/releases) for published releases.

## [unreleased] - 2026-12-15 (RustDB Web Studio, SQL Expansion & Multi-network USDT support)

- Fix WebAssembly playground initialization by isolating `/playground/` from any local native `/api/status` probing, moving `rustdb-wasm` into a dedicated ES-module Web Worker with coherent `/playground/manifest.json` validation (HTTP status, HTML fallback detection, `00 61 73 6d` Wasm magic, `application/wasm` MIME, ABI protocol v2), and adding `worker-src 'self'` to strict CSP. [6a718ff](https://github.com/AlleyNawaz/RustDB/commit/6a718ff)
- Redesign `/playground/` into RustDB Web Studio: multi-database IndexedDB persistence (`rustdb_studio_v2`) with atomic generation CAS commits, per-database `navigator.locks` + `BroadcastChannel` cross-tab protection, 1-generation corruption rollback, explicit opt-in Temporary Memory Mode, query cancellation (`Stop`), multi-tab SQL editor with syntax highlighting & capability-driven autocomplete, Create Table Wizard, PK-bound Row Editor, CSV import/export, `.rdb` backup/restore preview, visual `EXPLAIN` plans, and Storage/Trace/Schema/Limits Inspector (`136/136` WCAG AA contrast pairs). [57de363](https://github.com/AlleyNawaz/RustDB/commit/57de363)
- Expand pure-Rust `crates/engine` with `DROP TABLE [IF EXISTS]`, `ALTER TABLE` (`RENAME TO`, `ADD/RENAME/DROP COLUMN`), `UNIQUE`, `DEFAULT`, `CHECK`, `FOREIGN KEY` (`ON DELETE RESTRICT | CASCADE`, enabled by default), backward-compatible `RUSTDB01` v1 + IEEE CRC32-verified v2 snapshots, multi-row atomic `INSERT`, `INNER JOIN` / `LEFT [OUTER] JOIN` (equi-hash join), `DISTINCT`, aggregates (`COUNT`/`SUM`/`AVG`/`MIN`/`MAX`), `GROUP BY`, `HAVING`, `LIKE`/`IN`/`BETWEEN`, explicit transactions & savepoints (`BEGIN`/`COMMIT`/`ROLLBACK`/`SAVEPOINT`/`RELEASE`), ordered B-Tree secondary indexes (`CREATE [UNIQUE] INDEX` / `DROP INDEX`), and bounded `KV` commands with deterministic TTL. [41dea6e](https://github.com/AlleyNawaz/RustDB/commit/41dea6e) [d32133f](https://github.com/AlleyNawaz/RustDB/commit/d32133f) [60a3508](https://github.com/AlleyNawaz/RustDB/commit/60a3508) [df79cc7](https://github.com/AlleyNawaz/RustDB/commit/df79cc7)
- Add competitor research register (`docs/competitor-research.md`), machine-readable capability registry (`site/data/capabilities.json`), reproducible headless-browser WebAssembly benchmarks (`scripts/bench/run-wasm-bench.mjs`, `benchmarks/results/wasm-latest.json`), and browser-first documentation. [8df447b](https://github.com/AlleyNawaz/RustDB/commit/8df447b) [7cac581](https://github.com/AlleyNawaz/RustDB/commit/7cac581)
- Add the multi-network USDT donation page (`/support/`) with a single frozen configuration (`site/data/donations.json`) covering BNB Smart Chain (BEP20), Plasma (XPL), TRON (TRC20), Solana (SPL), and Optimism (OP), local SVG/PNG QR generation, clipboard copy, network-specific warnings, and independent `jsQR` verification tests. [8e4a5db](https://github.com/AlleyNawaz/RustDB/commit/8e4a5db) [055950f](https://github.com/AlleyNawaz/RustDB/commit/055950f) [56f5984](https://github.com/AlleyNawaz/RustDB/commit/56f5984) [ecc85be](https://github.com/AlleyNawaz/RustDB/commit/ecc85be)
- Integrate Support links and voluntary Apple-notarized macOS funding context across main navigation, homepage, Downloads, Roadmap, documentation footers, and the main site footer. [513ed87](https://github.com/AlleyNawaz/RustDB/commit/513ed87)
- Replace the stacked-box 3D illustration with a machined five-layer Three.js Data Core (`Overview`, `Query`, `Storage`, `Integrity` modes, raycast picking, pause control, theme lighting, and reduced-motion SVG poster). [6a22bdb](https://github.com/AlleyNawaz/RustDB/commit/6a22bdb)
- Rebuild the Data Foundry dark/light design system (`68/68` WCAG AA contrast checks) and synchronize theme persistence across the site, Studio, and browser playground. [b85f04b](https://github.com/AlleyNawaz/RustDB/commit/b85f04b)
- Rebuild the homepage with an eight-section architecture, live WebAssembly SQL lab executing against `rustdb-engine`, real 20-byte `RUSTDB01` hex cutaway, and refreshed dark/light Studio captures. [5aa1bd5](https://github.com/AlleyNawaz/RustDB/commit/5aa1bd5)
- Redesign documentation, benchmarks (with CSV cohort export), roadmap (with Grid/List toggle), Downloads hub, Studio showcase, and changelog timeline. [eaa5f6e](https://github.com/AlleyNawaz/RustDB/commit/eaa5f6e)
- Add a CoreGraphics Data Foundry `AppIcon.icns` generator for `RustDB.app` and expand macOS DMG verification to 44 checks. [4fad506](https://github.com/AlleyNawaz/RustDB/commit/4fad506)
- Add a native macOS launcher for Studio and the official Developer ID signing and notarization workflow. [75666f6](https://github.com/AlleyNawaz/RustDB/commit/75666f6)
- Add an independent macOS Developer Preview with ad-hoc signed DMGs, install and persistence tests, and SHA-256 checksums for Apple Silicon and Intel. [feb5f39](https://github.com/AlleyNawaz/RustDB/commit/feb5f39)
- Record documentation examples by running the real `rustdb-cli`. [254358e](https://github.com/AlleyNawaz/RustDB/commit/254358e)
- Rebuild the homepage around installing RustDB and running a first query. [037032d](https://github.com/AlleyNawaz/RustDB/commit/037032d)
- Add a roadmap with status, dependencies and links to implementation evidence. [f377776](https://github.com/AlleyNawaz/RustDB/commit/f377776)
- Report throughput and latency by workload group using validated benchmark data and link to the raw measurements. [9ad2289](https://github.com/AlleyNawaz/RustDB/commit/9ad2289)

## [0.2.0-dev] - 2026-12-12 (Development milestone)

- Add primary-key hash lookups, compound `WHERE`, `ORDER BY`, `LIMIT`, `OFFSET` and `EXPLAIN` while retaining the `RUSTDB01` v1 format. [5c46859](https://github.com/AlleyNawaz/RustDB/commit/5c46859)
- Add version flags, the read-only `rustdb-cli doctor` command, structured exit codes and the server’s `--seed-if-empty` alias. [c5c382b](https://github.com/AlleyNawaz/RustDB/commit/c5c382b)
- Add a reproducible release benchmark harness and preserve its raw measurements for primary-key lookups, scans and whole-snapshot writes. [bba50a2](https://github.com/AlleyNawaz/RustDB/commit/bba50a2)
- Add the searchable docs portal, product site and integrated browser playground. [f01f2a9](https://github.com/AlleyNawaz/RustDB/commit/f01f2a9)
- Add repository governance and the MIT license. [d236d3c](https://github.com/AlleyNawaz/RustDB/commit/d236d3c)

## [0.1.0] - 2026-12-07 (Initial prototype)

- Implement the `RUSTDB01` v1 binary format and a native store that replaces snapshots atomically. [e5f987c](https://github.com/AlleyNawaz/RustDB/commit/e5f987c)
- Validate and execute basic table creation, inserts, selects, updates and deletes in the Rust engine. [3931f4f](https://github.com/AlleyNawaz/RustDB/commit/3931f4f)
- Add the CLI with an interactive SQL prompt, inspection and backup and restore commands. [7fc71be](https://github.com/AlleyNawaz/RustDB/commit/7fc71be)
- Add the loopback server and Studio workbench for local SQL and database inspection. [70a7fbc](https://github.com/AlleyNawaz/RustDB/commit/70a7fbc)
- Compile the engine to WebAssembly and store browser databases in IndexedDB. [bb79a69](https://github.com/AlleyNawaz/RustDB/commit/bb79a69)
- Add the University Records example and standalone MySQL reference scripts. [29ab1c4](https://github.com/AlleyNawaz/RustDB/commit/29ab1c4)
