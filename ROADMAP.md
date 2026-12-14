<!-- Generated from site/data/roadmap.json by scripts/site/sync-roadmap.mjs. Do not edit directly. -->

# RustDB Roadmap

Status follows verifiable evidence. Released requires a published GitHub release tag and implementation or test links. Merged-but-unreleased work stays In progress. No delivery dates are committed and priorities may change.

Last reviewed: `2026-12-14`. Web view with filters and evidence details: [https://rustdb.vercel.app/roadmap/](https://rustdb.vercel.app/roadmap/).

## Status definitions

| Status | Meaning |
|---|---|
| **Released** | Available in a published GitHub release with tag and implementation or test links. |
| **In progress** | Active implementation on main or an active branch, with verifiable commit or test evidence. Merged-but-unreleased work lives here. |
| **Next** | Selected near-term work with explicit priority and completion criteria. |
| **Research** | Direction under investigation with an open design question. |
| **Blocked** | A named dependency or external prerequisite prevents progress. |

> No GitHub release has been published yet, so zero items are currently marked **Released**. Work that is already merged on `main` is listed as **In progress** with commit and test links until the first tagged release ships.

## Stage 1: First published developer preview

Publish the native RustDB app for Apple Silicon and Intel as a Developer Preview, with the bundled CLI and Studio, SHA-256 checksums, and native install-test reports.

### Core SQL subset [`In progress` (Merged on main, unreleased)]

CREATE TABLE, single-row INSERT, single-table SELECT with compound WHERE (AND, OR, NOT, parentheses, IS NULL), ORDER BY (NULLS LAST), LIMIT and OFFSET, UPDATE and DELETE with required WHERE, and EXPLAIN.

- **ID:** `sql-core` | **Category:** SQL | **Last reviewed:** 2026-12-13
- **Completion criteria:** Parser, validator, and executor tests pass on main; Every documented SQL statement has a recorded, CI-checked CLI example; Published in a tagged release
- **Evidence:** [Commit 5c46859 (compound WHERE, ORDER BY, LIMIT, EXPLAIN)](https://github.com/AlleyNawaz/RustDB/commit/5c46859), [index_sql_and_explain.rs integration tests](https://github.com/AlleyNawaz/RustDB/blob/main/crates/engine/tests/index_sql_and_explain.rs), [core_and_disk_matrix.rs test matrix](https://github.com/AlleyNawaz/RustDB/blob/main/crates/engine/tests/core_and_disk_matrix.rs)

### RUSTDB01 v1 single-file storage [`In progress` (Merged on main, unreleased)]

One deterministic binary .rdb file per database. Writes encode a complete snapshot to a sibling temp file, call sync_all, and atomically rename over the target while holding an OS advisory lock.

- **ID:** `storage-v1` | **Category:** Storage | **Last reviewed:** 2026-12-13
- **Completion criteria:** Every-byte truncation and write failpoint tests pass; Separate-process restart persistence verified by tests; Binary header and payload format documented byte by byte; Published in a tagged release
- **Evidence:** [Commit e5f987c (RUSTDB01 codec and NativeFileStore)](https://github.com/AlleyNawaz/RustDB/commit/e5f987c), [crates/engine/src/storage.rs](https://github.com/AlleyNawaz/RustDB/blob/main/crates/engine/src/storage.rs), [cli_and_restart.rs restart tests](https://github.com/AlleyNawaz/RustDB/blob/main/crates/cli/tests/cli_and_restart.rs)

### In-memory primary-key hash index [`In progress` (Merged on main, unreleased)]

Rebuilt on open for every table with a PRIMARY KEY. Equality lookups on the primary key use PrimaryKeyIndexScan instead of scanning every row.

- **ID:** `pk-index` | **Category:** Engine | **Last reviewed:** 2026-12-13
- **Dependencies:** `sql-core`
- **Completion criteria:** PrimaryKeyIndexScan results verified against full table scans; Measured against SeqScan in the release benchmark harness; Published in a tagged release
- **Evidence:** [Commit 5c46859 (PK hash index and EXPLAIN)](https://github.com/AlleyNawaz/RustDB/commit/5c46859), [Benchmark B02-indexed vs B02-seqscan](https://rustdb.vercel.app/benchmarks/)

### CLI, doctor diagnostics, and exit codes [`In progress` (Merged on main, unreleased)]

rustdb-cli subcommands for create, seed, open (REPL), exec, script, tables, schema, inspect, backup, validated restore, read-only doctor, and structured exit codes (0, 2, 3, 4).

- **ID:** `cli-tooling` | **Category:** Tooling | **Last reviewed:** 2026-12-13
- **Dependencies:** `storage-v1`
- **Completion criteria:** CLI and REPL tests pass across all subcommands; All exit codes and error messages verified against recorded docs examples; Published in a tagged release
- **Evidence:** [Commit c5c382b (--version, doctor, exit codes)](https://github.com/AlleyNawaz/RustDB/commit/c5c382b), [Commit 7fc71be (REPL, backup, restore)](https://github.com/AlleyNawaz/RustDB/commit/7fc71be)

### Local Studio server and WebAssembly playground [`In progress` (Merged on main, unreleased)]

rustdb-server serves the Studio UI on 127.0.0.1 against a local .rdb file with Host/Origin and token checks. The same pure-Rust engine compiled to WebAssembly powers the browser playground using local IndexedDB.

- **ID:** `studio-playground` | **Category:** Tooling | **Last reviewed:** 2026-12-13
- **Dependencies:** `sql-core`, `storage-v1`
- **Completion criteria:** Loopback server API and CSRF tests pass; WebAssembly build compiles with zero Clippy warnings and loads at /playground/; Published in a tagged release
- **Evidence:** [Commit 9282fe4 (loopback Axum server)](https://github.com/AlleyNawaz/RustDB/commit/9282fe4), [Commit bb79a69 (WebAssembly adapter)](https://github.com/AlleyNawaz/RustDB/commit/bb79a69), [Live Browser Playground](https://rustdb.vercel.app/playground/)

### Validated benchmark schema and raw evidence [`In progress` (Merged on main, unreleased)]

Versioned result schema with provenance, raw per-operation samples, rotated repetitions, correctness verification, and a validator that rejects incomplete, inconsistent, or synthetic data.

- **ID:** `bench-v1` | **Category:** Benchmarks | **Last reviewed:** 2026-12-13
- **Dependencies:** `pk-index`
- **Completion criteria:** 49 validator and summary tests pass; Clean-tree release baseline recorded and validated; Website charts and accessible tables built strictly from validated summaries
- **Evidence:** [Commit 7db7272 (result schema v1 harness)](https://github.com/AlleyNawaz/RustDB/commit/7db7272), [Commit 3977c4e (benchmark validator and tests)](https://github.com/AlleyNawaz/RustDB/commit/3977c4e), [Commit 707584b (clean-tree baseline run)](https://github.com/AlleyNawaz/RustDB/commit/707584b)

### macOS Developer Preview [`In progress` (Preview packaging and verification in CI)]

RustDB.app launches the real Rust database server locally, opens Studio, and includes the Rust CLI. The ad-hoc signed developer preview is distributed through GitHub Releases.

- **ID:** `macos-app` | **Category:** Distribution | **Last reviewed:** 2026-12-14
- **Dependencies:** `studio-playground`, `cli-tooling`
- **Completion criteria:** Apple Silicon and Intel DMGs pass signature, bundle, installation, launch, SQL, database creation, and disk persistence tests; GitHub prerelease includes the verified DMGs, SHA-256 checksums, and test reports; Downloads page links to the published DMGs with notarization status and installation steps
- **Evidence:** [Commit 5b0111f (RustDB.app launcher bundle)](https://github.com/AlleyNawaz/RustDB/commit/5b0111f), [Commit 4fad506 (Data Foundry AppIcon.icns and 44 checks)](https://github.com/AlleyNawaz/RustDB/commit/4fad506), [CI run 49153345628 (main arm64 and x86_64 success)](https://github.com/AlleyNawaz/RustDB/actions/runs/49153345628)

### Data Foundry product site, roadmap, and docs [`In progress` (Merged on main, live on Vercel)]

Data Foundry dark/light design system, precision-machined interactive 3D Data Core, live WebAssembly homepage SQL lab, self-hosted IBM Plex typography, 31-page CLI-verified docs, evidence-linked roadmap, benchmark explorer, and manifest-driven downloads.

- **ID:** `site-overhaul` | **Category:** Website | **Last reviewed:** 2026-12-13
- **Dependencies:** `bench-v1`, `macos-app`
- **Completion criteria:** All routes verified in desktop and mobile browsers across light and dark themes; Documented CLI examples pass automated drift checks; Merged to main and deployed on Vercel
- **Evidence:** [Commit 4e86755 (Data Foundry V4 merged to main)](https://github.com/AlleyNawaz/RustDB/commit/4e86755), [Commit 6a22bdb (machined 3D Data Core)](https://github.com/AlleyNawaz/RustDB/commit/6a22bdb), [Live production site (rustdb.vercel.app)](https://rustdb.vercel.app/)

## Stage 2: Official notarized macOS distribution

Issue a Developer ID signed and Apple-notarized release once Apple credentials are provisioned.

### Official Notarized Release [`Blocked` (Awaiting Apple Developer credentials)]

First tagged release publishing Developer ID signed, Apple-notarized, and stapled DMGs for Apple Silicon and Intel with SHA-256 checksums, build provenance attestations, and a verified release manifest.

- **ID:** `signed-release` | **Category:** Distribution | **Last reviewed:** 2026-12-14
- **Dependencies:** `macos-app`
- **Blocker:** No Apple Developer ID Application certificate or App Store Connect API notarization credentials are provisioned on this host or in the repository release environment.
- **Affected:** Developer ID signed and Apple-notarized builds in the official channel.
- **Next action:** When credentials are available, configure the seven secrets in the protected release environment, enable the official workflow and run it on the version tag.
- **Completion criteria:** Developer ID Application signing verified with strict codesign checks; xcrun notarytool returns Accepted and stapler validates each DMG; Browser-downloaded quarantined DMG launches cleanly on macOS; Release manifest updated from final published bytes
- **Evidence:** [Commit 75666f6 (protected release workflow and notarization script)](https://github.com/AlleyNawaz/RustDB/commit/75666f6), [Commit 20ca9e5 (validated release manifest generator)](https://github.com/AlleyNawaz/RustDB/commit/20ca9e5)

## Stage 3: Incremental storage and core relational constraints

Remove whole-file write amplification on durable inserts and move foreign-key and unique constraints into the core engine.

### Write-ahead log and incremental page storage [`Next` (Priority 1 after preview release)]

Replace whole-snapshot file rewrites on every write with checksummed write-ahead logging and fixed-size pages so durable insert cost stops growing linearly with database size.

- **ID:** `wal-pages` | **Category:** Storage | **Last reviewed:** 2026-12-13
- **Dependencies:** `storage-v1`
- **Completion criteria:** Append-only WAL with CRC32 record checksums and checkpoint compaction; Crash-recovery test suite covering torn WAL frames and partial checkpoints; Documented migration or compatibility path for existing RUSTDB01 v1 files; Measured durable insert improvement captured in the benchmark harness
- **Evidence:** [Current bottleneck: B04-insert-disk (~119 inserts/s whole-snapshot sync)](https://rustdb.vercel.app/benchmarks/), [Current durability boundary documentation](https://rustdb.vercel.app/docs/concepts/durability/)

### Engine-enforced FOREIGN KEY and UNIQUE constraints [`Next` (Priority 2 after preview release)]

Move referential integrity and non-primary unique column enforcement from the UniversityService demo wrapper into core DDL parsing, catalog metadata, and write validation.

- **ID:** `fk-unique` | **Category:** SQL | **Last reviewed:** 2026-12-13
- **Dependencies:** `sql-core`
- **Completion criteria:** CREATE TABLE accepts UNIQUE and REFERENCES (RESTRICT) clauses; INSERT, UPDATE, and DELETE enforce referential integrity atomically inside crates/engine; Error codes and compatibility matrix updated with tested CLI examples
- **Evidence:** [Current application-layer rules in crates/engine/src/service.rs](https://github.com/AlleyNawaz/RustDB/blob/main/crates/engine/src/service.rs), [Compatibility Matrix (unsupported DDL constraints)](https://rustdb.vercel.app/docs/compatibility/)

### Inner/left JOIN and core aggregates [`Next` (Priority 3 after preview release)]

Add INNER JOIN, LEFT JOIN, COUNT, SUM, MIN, MAX, AVG, and GROUP BY to the parser, validator, executor, and EXPLAIN plans.

- **ID:** `joins-aggregates` | **Category:** SQL | **Last reviewed:** 2026-12-13
- **Dependencies:** `sql-core`
- **Completion criteria:** Parser and AST support INNER/LEFT JOIN with ON predicates and GROUP BY aggregates; EXPLAIN reports actual join and aggregation operators; SQL NULL behavior matches documented three-valued rules across joins and aggregates
- **Evidence:** [Current rejection: JOIN returns unsupported_syntax](https://rustdb.vercel.app/docs/compatibility/), [Reference MySQL JOIN queries in mysql/04_relationships.sql](https://github.com/AlleyNawaz/RustDB/blob/main/mysql/04_relationships.sql)

## Stage 4: Longer-term research directions

Exploratory areas under investigation once incremental storage and core relational constraints are settled.

### Multi-statement transactions and isolation [`Research` (Open design question)]

Explicit BEGIN, COMMIT, and ROLLBACK transactions with a documented isolation level beyond single-statement autocommit.

- **ID:** `transactions` | **Category:** Engine | **Last reviewed:** 2026-12-13
- **Dependencies:** `wal-pages`
- **Open question:** How should multi-statement transaction state interact with the planned WAL and page storage, and should concurrent readers use snapshot isolation or single-writer locks?
- **Evidence:** [Current single-statement commit model](https://rustdb.vercel.app/docs/concepts/durability/)

### Persistent on-disk B+ tree indexes [`Research` (Open design question)]

Ordered on-disk B+ tree indexes supporting range predicates, secondary columns, and faster reopen without rebuilding hash maps in memory.

- **ID:** `btree-indexes` | **Category:** Engine | **Last reviewed:** 2026-12-13
- **Dependencies:** `wal-pages`, `pk-index`
- **Open question:** What page layout and fan-out work cleanly with RustDB's typed Value keys (i64, UTF-8 text, bool) while keeping the index code readable and bounded?
- **Evidence:** [Current in-memory PK hash index in crates/engine/src/catalog.rs](https://github.com/AlleyNawaz/RustDB/blob/main/crates/engine/src/catalog.rs)

### Authenticated remote server and typed client SDKs [`Research` (Open design question)]

Parameterized queries, authentication, role-based access enforcement on the server, TLS operations guidance, and client libraries for Rust, TypeScript, and Python.

- **ID:** `hardened-server` | **Category:** Tooling | **Last reviewed:** 2026-12-13
- **Dependencies:** `transactions`
- **Open question:** Should RustDB remain primarily an embedded single-file engine with a local Studio, or define a compact binary/HTTP wire protocol with explicit bind parameters?
- **Evidence:** [Current loopback-only server boundaries](https://github.com/AlleyNawaz/RustDB/blob/main/SECURITY.md)

### Optional key-value command mode [`Research` (Open design question)]

Separate explicit GET, SET, DEL, EXISTS, and TTL operations with documented memory accounting and independent key-value benchmarks.

- **ID:** `kv-mode` | **Category:** Engine | **Last reviewed:** 2026-12-13
- **Dependencies:** `wal-pages`
- **Open question:** Does a dedicated key-value command family belong inside rustdb-engine or as a separate storage mode, and can it be benchmarked cleanly against Redis with matched persistence semantics?
- **Evidence:** [Benchmark methodology on unmatched comparisons](https://rustdb.vercel.app/benchmarks/)
