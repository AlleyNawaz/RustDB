# RustDB System Architecture

RustDB follows a clean three-tier relational DBMS architecture implemented as a Cargo workspace with one shared pure-Rust database engine (`crates/engine`).

## 1. Three-Tier Architecture

| Tier | Responsibilities | Implemented Components |
|---|---|---|
| **1. Presentation Tier** | Accepts SQL commands and form input; displays tables, schemas, typed results (`NULL`, lossless `i64`), errors, and binary inspection output. | `crates/cli` (non-interactive CLI & REPL), `web/` (Workbench UI served by `crates/server` or static WASM bundle) |
| **2. Business Logic Tier** | Lexes SQL, builds typed AST, enforces demo role checks on parsed AST, validates schemas/types/constraints, executes candidate reads/mutations, and applies university domain rules. | `crates/engine/src/{lexer.rs, ast.rs, parser.rs, catalog.rs, validate.rs, executor.rs, service.rs}` |
| **3. Storage Tier** | Encodes/decodes deterministic `RUSTDB01` v1 binary snapshots, enforces bounds and integrity on load, manages single-writer locking, atomic temp-file replacement, and verified backups. | `crates/engine/src/{codec.rs, storage.rs}` (Native `std::fs`/`std::io` or Browser WASM + IndexedDB adapter) |

## 2. End-to-End Query Execution Pipeline

```mermaid
flowchart LR
    UI["Presentation (CLI / Workbench UI)"] -->|"SQL string + role"| LEX["Lexer (lexer.rs)"]
    LEX -->|"Token stream + spans"| PARSE["Recursive-Descent Parser (parser.rs)"]
    PARSE -->|"Typed AST (ast.rs)"| ROLE["AST Role Guard (executor.rs)"]
    ROLE -->|"Permitted Statement"| VAL["Schema & Type Validator (validate.rs)"]
    VAL -->|"Read-only SELECT"| SCAN["Row Scanner & Projector (executor.rs)"]
    VAL -->|"Mutating DDL / DML"| CAND["Cloned Candidate Database (catalog.rs)"]
    CAND -->|"Full table constraint check"| CODEC["RUSTDB01 Binary Codec (codec.rs)"]
    CODEC -->|"Atomic temp + sync + rename"| DISK["NativeFileStore (.rdb) / IndexedDB"]
    DISK -->|"Commit succeeds"| COMMIT["Swap In-Memory State"]
    COMMIT --> RES["Structured QueryResult + Trace"]
    SCAN --> RES
    RES -->|"Lossless WireValue JSON / Table"| UI
```

## 3. Workspace Crate Structure

- **`crates/engine` (`rustdb-engine`):** Zero external database dependencies. Uses `serde` solely for JSON/WASM transport structures (never for on-disk `.rdb` storage). Native filesystem operations (`NativeFileStore`) are gated with `#[cfg(not(target_arch = "wasm32"))]` so the exact same engine and binary codec compile cleanly to `wasm32-unknown-unknown`.
- **`crates/cli` (`rustdb-cli`):** Native command-line tool (`create`, `seed`, `open` REPL, `exec`, `script`, `tables`, `schema`, `inspect`, `backup`, `restore`).
- **`crates/server` (`rustdb-server`):** Local loopback (`127.0.0.1`) Axum HTTP server owning a single `Arc<Mutex<Engine<NativeFileStore>>>`, enforcing loopback `Host`/`Origin`, per-session `X-RustDB-Token` anti-CSRF protection, 128 KiB body cap, and lossless `i64` string transport.
- **`crates/wasm` (`rustdb-wasm`, optional browser playground):** Thin `wasm-bindgen` wrapper exposing the identical `rustdb-engine` and `RUSTDB01` codec to `web/transport.js` with browser-local IndexedDB persistence.

## 4. Candidate-Snapshot Execution vs Full ACID

RustDB guarantees statement-level validation and atomic file replacement on POSIX systems (write to sibling temp file via `create_new`, flush, `sync_all`, atomic `rename`, parent-directory `sync_all`). If validation fails or disk write fails before rename, both in-memory state and the prior `.rdb` file remain unchanged. If post-rename directory sync fails, the store transitions into an explicit `StorageUncertain` state and blocks subsequent writes until reopened and reconciled.

RustDB does **not** claim multi-statement transactions, write-ahead logging (WAL), MVCC concurrency, or crash-safe power-loss durability guarantees comparable to PostgreSQL, MySQL InnoDB, or SQLite.
