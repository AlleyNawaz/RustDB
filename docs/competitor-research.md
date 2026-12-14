# Competitor Research and Developer-Experience Opportunity Register

This document records documented operational, schema, type-system, and developer-experience limitations across PostgreSQL, MySQL, SQLite, Redis, and browser database platforms.

Scope note: PostgreSQL, MySQL, SQLite, and Redis are mature, production-proven systems with decades of engineering behind them. RustDB does not claim universal superiority over any of them. Instead, this register identifies concrete friction points where a strict, browser-first, pure-Rust embedded database can offer simpler defaults or clearer diagnostics, along with honest trade-offs and verifiable acceptance tests.

---

## 1. PostgreSQL (v17)

### 1.1 Query Plan Inspection and Maintenance Friction
- **Actual problem**: Developers frequently struggle to interpret raw `EXPLAIN` output, tune indexes, and monitor routine maintenance (`VACUUM` / autovacuum) and dead-tuple bloat caused by tuple-based MVCC. Long-running idle-in-transaction sessions can also block tuple cleanup and advance 32-bit transaction ID (`relfrozenxid`) age toward emergency read-only thresholds.
- **Source and version**: PostgreSQL 17 Official Documentation, Routine Vacuuming (`https://www.postgresql.org/docs/17/routine-vacuuming.html`); State of PostgreSQL 2024 Survey (`https://www.tigerdata.com/state-of-postgres/2024`); Datadog State of PostgreSQL (`https://www.datadoghq.com/state-of-postgres/`).
- **Existing solutions or workarounds**: `EXPLAIN (ANALYZE, BUFFERS)`, `pg_stat_statements`, `auto_explain`, `idle_in_transaction_session_timeout`, `pg_repack`, and external dashboards (pgAdmin, pganalyze).
- **RustDB's proposed improvement**:
  - **Implemented**: Built-in visual `EXPLAIN` plan view inside Web Studio (`/playground/`) displaying physical operators (`PrimaryKeyIndexScan`, `SecondaryIndexScan`, `SecondaryIndexRangeScan`, `HashInnerJoin`, `HashLeftOuterJoin`, `SeqScan`, `GroupAggregate`, `Sort`, `LimitOffset`, `Project`), plus live Storage & Trace inspectors and explicit transaction-status indicators (`In Transaction`) in the status bar.
  - **Planned**: Idle-transaction timeouts and WAL checkpoint metrics when multi-connection server concurrency is added.
- **Engineering requirements**: Plan rows emitted directly by the actual Rust planner/executor (never fabricated in JS); visual plan cards synced with real operator names and row-scan counts.
- **Trade-offs**: Whole-snapshot persistence avoids MVCC dead-tuple bloat entirely on small local databases, at the cost of O(database size) write amplification per durable commit until page-level WAL/B-Tree storage is introduced.
- **Acceptance tests**: `crates/engine/tests/index_sql_and_explain.rs`, `crates/engine/tests/tx_indexes_and_kv.rs`, `scripts/browser-qa/interactions.mjs` (`EXPLAIN` visual plan checks).

---

## 2. MySQL (v8.4 LTS / v9.x)

### 2.1 Implicit Commits During DDL Inside Transactions
- **Actual problem**: Executing DDL statements (`CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, `CREATE INDEX`) inside an open MySQL transaction triggers an implicit `COMMIT` of prior DML changes, preventing atomic rollback of combined schema+data migrations. Online DDL can also still require exclusive metadata locks (MDL) during preparation/commit phases.
- **Source and version**: MySQL 8.4 Reference Manual, Statements That Cause an Implicit Commit (`https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html`) and InnoDB Online DDL Limitations (`https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-limitations.html`).
- **Existing solutions or workarounds**: Running DDL outside transaction blocks, external migration tools (`gh-ost`, `pt-online-schema-change`), and explicit lock wait timeouts.
- **RustDB's proposed improvement**:
  - **Implemented**: Transactional DDL inside `BEGIN ... COMMIT` / `ROLLBACK` / `SAVEPOINT` and atomic multi-statement scripts (`Run Script`): `CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, and `CREATE INDEX` stage on a candidate snapshot and roll back completely if a later statement fails or `ROLLBACK` is executed.
- **Engineering requirements**: All DDL mutations operate on a cloned candidate `Database`, pass full cross-table `validate_all()` checks, and only publish on `COMMIT` (or statement success outside a transaction).
- **Trade-offs**: Cloning candidate state keeps DDL transactional and crash-safe for browser/embedded datasets up to 32 MiB, whereas multi-gigabyte server tables require lock-aware online page migrations.
- **Acceptance tests**: `crates/engine/tests/ddl_and_constraints.rs`, `crates/engine/tests/tx_indexes_and_kv.rs`, `crates/wasm/src/lib.rs` (`execute_script_atomic_json`).

### 2.2 Historical Mode-Dependent Type Coercion
- **Actual problem**: Non-strict SQL modes historically coerced invalid inserts or truncated values into warnings rather than errors, causing silent data corruption unless strict mode (`STRICT_TRANS_TABLES` / `STRICT_ALL_TABLES`) was verified across server and client sessions. (MySQL 8.4 defaults to strict mode, though legacy configs still override it.)
- **Source and version**: MySQL 8.4 Reference Manual, Server SQL Modes (`https://dev.mysql.com/doc/refman/8.4/en/sql-mode.html`).
- **Existing solutions or workarounds**: Enforcing `STRICT_ALL_TABLES` globally in `my.cnf` and auditing session overrides.
- **RustDB's proposed improvement**:
  - **Implemented**: Strict static typing (`INTEGER`, `TEXT`, `BOOLEAN`) with zero permissive mode switch; incompatible literals, 64-bit integer overflows, and `NOT NULL`/`CHECK`/`UNIQUE`/`FOREIGN KEY` violations always fail immediately with structured error codes and UTF-8 spans.
- **Engineering requirements**: Typed AST/validator checks before any storage mutation; lossless string `WireValue` transport so JavaScript `Number` never rounds 64-bit integers.
- **Trade-offs**: No automatic string-to-integer coercion requires explicit typed literals in SQL and CSV import type mapping.
- **Acceptance tests**: `crates/engine/tests/core_and_disk_matrix.rs`, `scripts/site/studio-web.test.mjs` (`serializeRowsToTypedJson` lossless `i64` test).

---

## 3. SQLite (v3.37+ / v3.46+)

### 3.1 Foreign Key Enforcement Disabled by Default
- **Actual problem**: For backwards compatibility, SQLite ships with `PRAGMA foreign_keys = OFF` on every new connection. Developers routinely declare `REFERENCES` constraints that silently go unenforced unless every connection explicitly issues `PRAGMA foreign_keys = ON`.
- **Source and version**: SQLite Official Documentation, Foreign Key Support (`https://www.sqlite.org/foreignkeys.html`).
- **Existing solutions or workarounds**: Running `PRAGMA foreign_keys = ON;` in connection-pool initialization hooks on every open.
- **RustDB's proposed improvement**:
  - **Implemented**: Foreign key enforcement (`REFERENCES parent(col) [ON DELETE RESTRICT | CASCADE]`) is strictly **ON by default** on every `CREATE TABLE`, `INSERT`, `UPDATE`, `DELETE`, `DROP TABLE`, `ALTER TABLE`, and snapshot decode, with no hidden pragma required.
- **Engineering requirements**: Cross-table referential integrity checked inside `Database::validate_foreign_keys()`, with recursive bounded `ON DELETE CASCADE` and drop/alter dependency checks.
- **Trade-offs**: Slightly higher write validation overhead when deleting/updating parent tables; intentional bulk reloads must drop or order child tables first.
- **Acceptance tests**: `crates/engine/tests/ddl_and_constraints.rs` (`foreign_keys_restrict_cascade_and_drop_protection`).

### 3.2 Dynamic Manifest Typing by Default vs. `STRICT` Tables
- **Actual problem**: Standard SQLite tables use dynamic type affinity, permitting text strings inside `INTEGER` columns unless every table explicitly opts into `STRICT` (added in SQLite 3.37.0).
- **Source and version**: SQLite Official Documentation, Datatypes In SQLite (`https://www.sqlite.org/datatype3.html`) and STRICT Tables (`https://www.sqlite.org/stricttables.html`).
- **Existing solutions or workarounds**: Appending `STRICT` to every `CREATE TABLE` definition and adding `CHECK(typeof(col) = ...)` constraints.
- **RustDB's proposed improvement**:
  - **Implemented**: Every RustDB table is strict by default. Column types (`INTEGER`, `TEXT`, `BOOLEAN`) are enforced on every write and verified on binary `.rdb` decode.
- **Engineering requirements**: Strict cell validation in `Table::validate_row_shape` and `codec::decode_snapshot`.
- **Trade-offs**: Schemaless heterogeneous columns require JSON-in-TEXT or separate tables rather than mixed-type columns.
- **Acceptance tests**: `crates/engine/tests/core_and_disk_matrix.rs`, `crates/engine/src/codec.rs` unit tests.

### 3.3 Single-Writer Lock Conflicts Across Browser Tabs
- **Actual problem**: Local embedded databases (native SQLite files or browser OPFS/IndexedDB databases) use a single-writer model; concurrent tabs or processes writing simultaneously risk `SQLITE_BUSY` errors or last-write-wins snapshot clobbering.
- **Source and version**: SQLite Official Documentation, File Locking And Concurrency (`https://www.sqlite.org/lockingv3.html`); MDN Web Locks API (`https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API`).
- **Existing solutions or workarounds**: WAL mode + `PRAGMA busy_timeout` on native; SharedWorker or Web Locks coordination in browsers.
- **RustDB's proposed improvement**:
  - **Implemented**: Per-database `navigator.locks` exclusive writer coordination + monotonic `generation` Compare-And-Swap (CAS) inside atomic IndexedDB transactions + `BroadcastChannel` stale-tab refresh notifications + explicit Read-Only banner with one-click Take Control / Refresh.
- **Engineering requirements**: Single IndexedDB transaction updating snapshot bytes + committed generation pointer + metadata together; strict rejection if `expectedGeneration !== currentGeneration`.
- **Trade-offs**: Second open tab defaults safely to read-only rather than attempting concurrent multi-tab merges.
- **Acceptance tests**: `site/studio-web/storage.mjs` CAS commit guard, `scripts/browser-qa/interactions.mjs` + parameterized QA suite.

---

## 4. Redis (v7.4)

### 4.1 Blocking `KEYS` Scans and Unbounded Memory Risks
- **Actual problem**: Redis executes commands on a single-threaded event loop; running `KEYS *` on large keyspaces blocks all clients, and misconfigured `maxmemory` / persistence settings (`SAVE` vs `BGSAVE` fork spikes) can stall latency or evict unexpected keys.
- **Source and version**: Redis 7.4 Documentation, `KEYS` command (`https://redis.io/docs/latest/commands/keys/`), Memory Eviction (`https://redis.io/docs/latest/operate/oss_and_stack/reference/eviction/`), Persistence (`https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/`).
- **Existing solutions or workarounds**: Using cursor-based `SCAN`, tuning `maxmemory-policy`, and using `BGSAVE` / AOF `appendfsync everysec`.
- **RustDB's proposed improvement**:
  - **Implemented**: Optional bounded Redis-inspired `KV` commands (`KV SET ... [EX sec]`, `KV GET`, `KV DEL`, `KV EXISTS`, `KV TTL`, `KV KEYS [prefix]`) running inside the dedicated off-main-thread Web Worker, strictly capped at `MAX_KV_ENTRIES = 10,000` and `MAX_TEXT_BYTES = 64 KiB` per entry, persisted deterministically alongside relational tables in CRC32-verified `RUSTDB01` v2 snapshots with deterministic clock support.
- **Engineering requirements**: Bounded capacity limits returning `ErrorKind::LimitExceeded` cleanly; off-main-thread worker execution with Stop/Cancel recovery; deterministic TTL testing via explicit clock injection.
- **Trade-offs**: RustDB's local KV store is designed for lightweight local/browser state and learning alongside SQL tables, not distributed sub-millisecond multi-million-QPS caching or Redis data structures (Streams, Sorted Sets, Pub/Sub).
- **Acceptance tests**: `crates/engine/tests/tx_indexes_and_kv.rs`, `scripts/browser-qa/interactions.mjs` (`KV SET + KV GET` in browser Wasm).

---

## 5. Browser Delivery, Wasm Loading, and Local Storage Safety

### 5.1 Silent Wasm Fallback Failures and Browser Storage Eviction
- **Actual problem**: Browser Wasm apps commonly fail silently when static hosts return HTML 404/SPA fallbacks or wrong MIME types for `.wasm` files, or when strict private browsing blocks IndexedDB and apps silently fall back to ephemeral RAM without telling users.
- **Source and version**: MDN WebAssembly `instantiateStreaming` (`https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/instantiateStreaming_static`); MDN Storage Quotas and Eviction Criteria (`https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria`); MDN `IDBTransaction` (`https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction`).
- **Existing solutions or workarounds**: Content-hashed asset manifests, explicit magic-byte checks, `navigator.storage.estimate()`, and portable file export.
- **RustDB's proposed improvement**:
  - **Implemented**: Dedicated ES-module Worker with coherent `/playground/manifest.json`, explicit HTTP status + HTML fallback + `00 61 73 6d` Wasm magic + `application/wasm` MIME + ABI protocol v2 checks; zero native `/api/status` probing on public `/playground/`; explicit IndexedDB-unavailable screen requiring user opt-in for Temporary Memory Mode; 1-generation corruption rollback (`previousBytes`); and lossless `.rdb`, `.sql`, `.csv`, and typed `.json` export/restore.
- **Engineering requirements**: Strict CSP (`script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'`), immutable hashed `/playground/assets/*`, no-cache `/playground/manifest.json`.
- **Trade-offs**: Browser storage remains subject to browser-origin eviction policies unless persistent storage is granted or users export `.rdb` backups; OPFS worker sync access handles remain a future optimization path after IndexedDB correctness.
- **Acceptance tests**: `scripts/site/studio-web.test.mjs`, `scripts/browser-qa/interactions.mjs`, `scripts/site/vercel-sim.sh`.
