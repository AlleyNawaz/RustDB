# RustDB Architecture and Design Decisions

## D01: Cargo Workspace Layout
- Decision: Structure the project as a Cargo workspace with `crates/engine` (pure Rust engine + binary codec + native fs adapter gated cleanly from wasm), `crates/cli` (native command-line interface and REPL), `crates/server` (local loopback Axum HTTP server serving the workbench UI), and `crates/wasm` (optional browser WebAssembly bindings added after P0 passes).
- Rationale: Keeps SQL lexing, parsing, validation, execution, and binary serialization in one single source of truth shared across CLI, local GUI server, and optional browser WASM build.

## D02: Original Binary Snapshot Format (`RUSTDB01` v1)
- Decision: Use a deterministic little-endian single-file binary snapshot format containing an 8-byte ASCII magic header (`RUSTDB01`), `u16` version (`1`), `u16` flags (`0`), `u64` payload length, and length-prefixed catalog and row records.
- Rationale: Satisfies original Rust file I/O storage without external DB libraries, keeps catalog metadata and row records consistent within one atomic file replacement, and makes byte-level hex dumps straightforward to explain in the viva.

## D03: Bounded Resource Limits
- Decision: Enforce explicit limits across engine, parser, server, and binary decoder:
  - SQL input: 64 KiB
  - Identifier length: 64 ASCII bytes (canonical lowercase)
  - Tables per database: 128
  - Columns per table: 64
  - Rows per table: 10,000
  - Text cell payload: 64 KiB
  - Total snapshot binary size: 32 MiB
- Rationale: Prevents allocation explosions on untrusted or corrupt binary files and keeps scans predictable for an educational single-user engine.

## D04: Candidate-Snapshot Mutation and Atomic Replacement
- Decision: Execute all mutating statements (`CREATE TABLE`, `INSERT`, `UPDATE`, `DELETE`) against a cloned candidate `Database` state, validate all constraints on the final candidate, encode to binary, write to a unique sibling temporary file via `create_new`, flush and `sync_all`, rename over the target file, and sync the parent directory (where supported). Update in-memory state only after persistence succeeds. Read-only `SELECT` statements never write to disk.
- Rationale: Prevents partial writes, failed-validation mutations, and file truncation on error without falsely claiming full WAL/ACID crash recovery.

## D05: Lossless 64-Bit Integer Transport for Web UI and WASM
- Decision: Serialize `Value::Integer(i64)` values across JSON/WASM boundaries as tagged objects or exact string representations alongside type metadata (e.g., `{"type":"integer","value":"9223372036854775807"}`), never rounding through JavaScript `Number`.
- Rationale: Preserves full `i64::MIN` to `i64::MAX` fidelity in the GUI and WASM playground (`CORE-045`, `CORE-046`).

## D06: Local Web GUI Stack and Antislop Direction
- Decision: Use Axum bound exclusively to `127.0.0.1` serving plain static HTML, CSS, and vanilla ES modules (`web/`) with zero frontend bundler complexity. Visual identity follows a professional database workbench: neutral charcoal/slate dark default with a restrained Rust warm-orange accent (`#d96b27`) and a fully verified light theme toggle, using system sans for chrome and monospace for SQL/data.
- Rationale: Reuses the exact same frontend cleanly for native mode and optional WASM mode, avoids unnecessary npm build fragility, and complies with antislop craftsmanship rules.

## D07: Relationship Enforcement Transparency
- Decision: Core engine enforces `PRIMARY KEY` (unique + implicit `NOT NULL`), `NOT NULL`, and strict column types (`INTEGER`, `TEXT`, `BOOLEAN`). University cross-table relationships (foreign-key existence, parent delete/ID-update restrictions, unique department names, unique student emails, unique `(student_id, course_id, semester)` enrollments, and domain checks) are enforced in a dedicated Rust `UniversityService` layer and explicitly labeled as application-side checks unless/until optional P1 engine-level FK RESTRICT is implemented and tested.
- Rationale: Matches Proposal Section 7 (page 4) honestly and draws a clear educational contrast with the MySQL reference schema (`FOREIGN KEY ... ON DELETE RESTRICT ON UPDATE RESTRICT` and `UNIQUE`).

## D08: Shared-Engine WebAssembly Playground with Browser IndexedDB
- Decision: Compile the exact `rustdb-engine` crate (via `crates/wasm` and `wasm-bindgen`) to `wasm32-unknown-unknown` (`web/wasm/rustdb_wasm_bg.wasm`), served in `/playground/` via a dedicated ES-module Web Worker (`site/studio-web/worker.mjs`) loaded from an immutable content-hashed build manifest (`/playground/manifest.json`) with zero native `/api/status` probing. Keep `web/` intact for the native loopback Axum server (`crates/server`).
- Rationale: Eliminates the public disconnected-state failure mode completely, prevents UI main-thread jank, supports hard query cancellation via worker termination/recovery, enforces strict CSP (`worker-src 'self'`), and provides crash-safe multi-database IndexedDB persistence with single-transaction generation CAS commits, per-database `navigator.locks`, `BroadcastChannel` stale-tab notices, and 1-generation corruption rollback.

## D09: Backward-Compatible `RUSTDB01` v1 + Checksummed v2 Codec
- Decision: Emit exact byte-for-byte `RUSTDB01` v1 snapshots (`version = 1`, `flags = 0`) whenever a database uses only v1 schema features, and emit `RUSTDB01` v2 (`version = 2`, `flags = 0x0001` with trailing 4-byte little-endian IEEE CRC32) whenever extended column constraints (`UNIQUE`, `DEFAULT`, `CHECK`, `FOREIGN KEY`), secondary indexes, or KV entries are present.
- Rationale: Guarantees zero regression on existing `.rdb` files and golden byte tests while detecting single-bit storage corruption deterministically across native and browser runtimes with zero additional crate dependencies.

## D10: Contextual SQL Keywords for Extended Grammar
- Decision: Parse newly added SQL and KV keywords (`ALTER`, `IF`, `EXISTS`, `UNIQUE`, `DEFAULT`, `CHECK`, `CASCADE`, `RESTRICT`, `LEFT`, `OUTER`, `AS`, `DISTINCT`, `GROUP`, `HAVING`, `LIKE`, `ESCAPE`, `IN`, `BETWEEN`, `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`, `INDEX`, `KV`, `GET`, `DEL`, `TTL`, `KEYS`, `EX`) contextually in `parser.rs` rather than adding them to the global reserved identifier blocklist.
- Rationale: Keeps existing user table and column names (such as `count`, `status`, `value`, `key`, `default`, `index`) 100% valid while providing a rich standard SQL dialect.
