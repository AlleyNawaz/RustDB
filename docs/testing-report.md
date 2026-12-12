# RustDB Testing and Verification Report

This report records actual tests executed across the RustDB pure-Rust engine, binary storage layer, CLI/REPL, native HTTP workbench server, live browser GUI (Native and WebAssembly + IndexedDB modes), and independent MySQL reference schema. Every status reflects direct execution evidence on the verified host environment.

## 1. Verified Test Environment

- **Host OS / Architecture:** macOS arm64 (Apple Silicon)
- **Rust Toolchain:** `rustc 1.100.1`, `cargo 1.100.1`, `rustfmt 1.11.0-stable`, `clippy 0.1.100`
- **WebAssembly Toolchain:** `wasm32-unknown-unknown` target, `wasm-pack 0.15.1`
- **Node.js:** `v26.13.1` (syntax validation only via `node --check`)
- **MySQL Reference Server:** Homebrew `mysql Ver 26.10.0` (isolated temporary `mysqld` on `127.0.0.1:3317`, strict SQL mode `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION`, cleaned up after verification)
- **Browser QA Engine:** Live headless/webview browser verification at desktop (`1280x800`) and mobile (`390x844`, `320x640`) viewports
- **CI Workflow:** `.github/workflows/ci.yml` configured for `ubuntu-latest` (`fmt`, `test`, `clippy`, `wasm32-unknown-unknown` clippy, release build, `dist/` assembly)
- **Platforms Not Executed Directly:** Windows (PowerShell build/run commands are documented from Cargo conventions and explicitly noted as not executed on a Windows host)

## 2. Automated Cargo Test Suite Summary

Executed via `cargo test --workspace` and `./scripts/check-release.sh` (all 32 automated Rust test functions passing; 0 failed, 0 ignored):

| Crate | Test Binary | Tests | Coverage | Status |
|---|---|---|---|---|
| `rustdb-engine` | Unit tests (`src/lib.rs`) | 21 | Identifiers, `WireValue` 64-bit extremes, `sql_quote_text`, catalog PK/column rules, deterministic `BTreeMap` order, UTF-8/comment/operator/i64 lexer, script splitter, parser valid & invalid syntax, `RUSTDB01` golden bytes (`STORAGE-022`), every-byte truncation (`STORAGE-023`), corrupt headers/tags/UTF-8/booleans, exclusive file create, path traversal guard, write-fault injection (`FailBeforeWrite`, `FailBeforeRename`, `FailAfterRenameSync`), backup collision & corrupt restore | Pass |
| `rustdb-engine` | `tests/core_and_disk_matrix.rs` | 4 | Full `CORE-001`..`CORE-084` in-memory parity matrix, full `DISK-001`..`DISK-084` persistent disk reopen matrix, codec schema/row integrity corruption matrix, write-failure state preservation | Pass |
| `rustdb-engine` | `tests/university_service.rs` | 2 | `SYSTEM-036`..`SYSTEM-041` (seed counts, invalid FK rejection, parent delete RESTRICT, PK update RESTRICT, unique dept/email/enrollment tuple, credit hours `1..=6`, allowed status set, linked enrollment view), `SYSTEM-042`..`SYSTEM-043` (AST role simulation & raw SQL orphan visibility) | Pass |
| `rustdb-cli` | `tests/cli_and_restart.rs` | 3 | Full CLI lifecycle (`create`, `seed`, `tables`, `schema`, `exec`, `inspect`, `backup`, `restore --confirm`) with separate OS process restart persistence (`STORAGE-026`), non-destructive `seed` guard, multiline REPL (`REPL-020`), no-semicolon REPL (`REPL-021`), trailing-command rejection (`REPL-076`), `.help`/`.tables`/`.schema`/`.inspect`/`.backup` meta-commands | Pass |
| `rustdb-server` | `tests/server_api.rs` | 1 | Loopback Axum HTTP API: `X-RustDB-Token` anti-CSRF enforcement, cross-origin rejection (`403`), AST-parsed Viewer write denial (`403`), lossless `i64::MAX`/`i64::MIN` JSON wire values, verified `.rdb` backup download, university CRUD & referential checks | Pass |
| `rustdb-wasm` | Unit tests (`src/lib.rs`) | 1 | `WasmRustDb` adapter parity: seeded tables, AST Viewer write denial, lossless `i64::MAX`/`i64::MIN` JSON round-trip, `RUSTDB01` binary snapshot export & reload into fresh instance | Pass |

Additional quality gates executed cleanly:
- `cargo fmt --all -- --check`: Pass
- `cargo clippy --workspace --all-targets -- -D warnings`: Pass (0 warnings)
- `cargo clippy -p rustdb-wasm --target wasm32-unknown-unknown -- -D warnings`: Pass (0 warnings)
- `cargo build --release --workspace`: Pass
- `node --check web/transport.js && node --check web/app.js`: Pass
- `./scripts/build-web.sh` (full `wasm-pack` release build + `dist/` allowlist audit): Pass (`rustdb_wasm_bg.wasm`, 362,020 bytes)
- `env -i PATH="/usr/bin:/bin" HOME="/tmp/fakehome" bash scripts/build-web.sh --prebuilt-ok` (Node-only Vercel container simulation): Pass

## 3. Mandatory Testing Checklist (T01-T24)

| ID | Verification Requirement | Evidence Source | Status |
|---|---|---|---|
| T01 | Create and open local database file (`.rdb`) | `storage::tests::create_open_exclusive_and_missing_errors`, `cli_and_restart.rs` | Pass |
| T02 | `CREATE TABLE` valid schemas and reject duplicate/invalid/multi-PK/reserved schemas | `CORE-027`..`CORE-035`, `DISK-027`..`DISK-035`, `catalog::tests` | Pass |
| T03 | `INSERT` positional & column-mapped valid rows, escaped quotes, UTF-8, `i64` bounds | `CORE-036`..`CORE-060`, `DISK-036`..`DISK-060` | Pass |
| T04 | `SELECT *`, projected columns, `WHERE` operators (`=`, `!=`, `<>`, `<`, `<=`, `>`, `>=`), NULL unknown semantics | `CORE-001`..`CORE-026`, `DISK-001`..`DISK-026` | Pass |
| T05 | `UPDATE` single/multiple rows, required `WHERE`, 0-match no-write check, atomic PK collision rollback | `CORE-061`..`CORE-071`, `DISK-061`..`DISK-071` | Pass |
| T06 | `DELETE` matching rows, required `WHERE`, 0-match no-write check, GUI modal confirm & cancel | `CORE-072`..`CORE-075`, `DISK-072`..`DISK-075`, native browser QA | Pass |
| T07 | Type mismatch, `NOT NULL` violation, duplicate `PRIMARY KEY`, PK `NULL` rejection without corrupting state | `CORE-049`..`CORE-058`, `DISK-049`..`DISK-058`, native & WASM browser QA | Pass |
| T08 | Lexer & parser error handling: unterminated string, unknown char, `i64` overflow, unsupported JOIN/OR/DROP, trailing statement | `lexer::tests`, `parser::tests`, `CORE-076`..`CORE-084`, `REPL-076` | Pass |
| T09 | Persistence across full OS process restart (CLI exit and fresh process reopen) | `cli_full_lifecycle_and_separate_process_restart_persistence` (`STORAGE-026`) | Pass |
| T10 | Binary format golden bytes (`RUSTDB01`), every-byte truncation rejection, header/tag/UTF-8/integrity corruption rejection | `codec::tests::golden_bytes_match_encoder_and_decode_exact_db` (`STORAGE-022`), `every_byte_truncation_is_rejected_without_panic` (`STORAGE-023`), `STORAGE-001`..`021` | Pass |
| T11 | Crash-safe atomic write fault injection (`FailBeforeWrite`, `FailBeforeRename`, `FailAfterRenameSync` -> `StorageUncertain`), lock contention, path traversal guard | `storage::tests`, `storage_engine_write_failure_preserves_in_memory_and_disk_state` (`STORAGE-024`..`035`) | Pass |
| T12 | Verified `.rdb` backup (refuses overwrite) and validated restore (`--confirm`, rejects corrupt files, optional `--safety-backup`) | `storage::tests::backup_collision_and_corrupt_restore_handling`, `cli_and_restart.rs`, native & WASM `Backup .rdb` downloads | Pass |
| T13 | University schema (`departments`, `students`, `courses`, `enrollments`), synthetic seed (4/8/6/10), application-side FK/UNIQUE/RESTRICT/domain rules, linked view, raw SQL orphan detection | `tests/university_service.rs` (`SYSTEM-036`..`043`), native & WASM browser QA | Pass |
| T14 | Independent MySQL reference schema, seed, CRUD, 5-table `INNER JOIN`, and all 9 integrity checks | Live execution against MySQL `26.10.0` (see Section 4 below) | Pass |
| T15 | MySQL DCL demonstration (`CREATE USER`, `GRANT SELECT`, `SELECT` succeeds, `INSERT` denied `1142`, `REVOKE SELECT`, `SELECT` denied `1142`, cleanup) | Live execution against MySQL `26.10.0` (`SYSTEM-053`, see Section 4 below) | Pass |
| T16 | Native Workbench GUI live browser verification (SQL workbench, explorer, schema viewer, error banners, Engine Inspector, University Records, Catalog tab) | Live browser QA on `http://127.0.0.1:3030` (0 console errors, 0 page errors) | Pass |
| T17 | Role simulation enforced on parsed AST (`Viewer` blocked `403`, `Editor` DML-only, `Admin` DDL+DML) + explicit educational boundary label | `tests/university_service.rs`, `tests/server_api.rs`, native & WASM browser QA | Pass |
| T18 | Security & responsive UX: XSS `<img src=x onerror=alert(1)>` rendered as text (0 alerts), lossless `i64::MAX`/`i64::MIN`, Dark + Light themes, desktop `1280x800` and mobile `390x844`/`320x640` with 0 horizontal overflow and drawer toggle | Live browser QA on `http://127.0.0.1:3030` (verified screenshots in `docs/screenshots/`) | Pass |
| T19 | Zero external DB engine dependencies in Cargo workspace (`Cargo.toml`, `Cargo.lock`) | Direct dependency inspection (`serde`, `serde_json`, `axum`, `tokio`, `wasm-bindgen` only; zero SQLite/MySQL/Postgres/embedded KV crates) | Pass |
| T20 | Complete documentation: ERD, 3NF normalization, storage format + actual hex dump, SQL subset, architecture, MySQL comparison, demo script, 50-question viva guide | `docs/*.md`, `README.md`, `mysql/README.md` | Pass |
| T21 | Incremental Conventional Commits and verified pushes to `https://github.com/AlleyNawaz/RustDB` (`main`) | `git log --oneline` and `git fetch origin` SHA match on `main` | Pass |
| T22 | WebAssembly + IndexedDB browser playground built from same `rustdb-engine` crate and verified live over HTTP (reload persistence, `.wasm` MIME type, parity) | `wasm-pack` build + live browser QA on `http://127.0.0.1:4173` (`SYSTEM-054`, `SYSTEM-055`, 0 console/page errors, `docs/screenshots/workbench_wasm_playground.png`) | Pass |
| T23 | Live Vercel production URL verification (`SYSTEM-059`) | Live Production deployment at `https://rustdb.vercel.app` (commit `d9f3784`, deployment `dpl_BVZGh8ahF5XwURbjUM9j1GioW3U7`, HTTP `200` on all 6 static/WASM assets, `0` console/page errors, SQL execution, Engine Inspector AST + `RUSTDB01` hex, and IndexedDB reload persistence verified) | Pass |
| T24 | Antislop Delivery Gate audit (Hard Gate, Purpose Gate, Liveliness, Craftsmanship, zero em dashes, zero fabricated claims, zero private ID leaks) | Code/UI inspection + live browser click-through + release scan | Pass |

## 4. Independent MySQL Reference Verification (`mysql Ver 26.10.0`)

Executed live against an isolated temporary `mysqld` instance on `127.0.0.1:3317` (strict SQL mode; existing local Homebrew data directory untouched and temp server cleaned up afterward):

1. **`mysql/01_schema.sql`**: Exit 0. Created `rustdb_reference` with `departments`, `students`, `courses`, and `enrollments` (`InnoDB`, `utf8mb4`, `BIGINT` keys, `PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY ... ON DELETE RESTRICT ON UPDATE RESTRICT`, and `CHECK` constraints).
2. **`mysql/02_seed.sql`**: Exit 0. Inserted identical synthetic dataset (4 departments, 8 students, 6 courses, 10 enrollments).
3. **`mysql/03_crud.sql`**: Exit 0. Verified `SHOW TABLES`, `DESCRIBE`, `SHOW CREATE TABLE enrollments`, `INSERT` (student 109), `SELECT ... WHERE department_id = 2` (3 rows), `UPDATE` (`Tariq M. Demo`), and `DELETE` cleanup.
4. **`mysql/04_relationships.sql`**: Exit 0. 5-table `INNER JOIN` returned all 10 linked enrollment rows (`1001`..`1010`), matching `UniversityService::list_linked_enrollments()` row-for-row; department aggregation returned exact counts (`1: 3/2`, `2: 2/2`, `3: 2/1`, `4: 1/1`).
5. **`mysql/05_integrity_checks.sql`**: Triggered all 9 expected engine-level constraint failures:
   - Duplicate department PK (`1`): `ERROR 1062 (23000)`
   - `NULL` student `full_name`: `ERROR 1048 (23000)`
   - Duplicate student `email`: `ERROR 1062 (23000)`
   - Invalid student `department_id` (`999`): `ERROR 1452 (23000)`
   - Invalid enrollment `student_id` (`999`): `ERROR 1452 (23000)`
   - Duplicate `(student_id, course_id, semester)` tuple (`101-201-Fall 2026`): `ERROR 1062 (23000)`
   - Delete referenced department (`1`): `ERROR 1451 (23000)`
   - Update referenced student PK (`101 -> 901`): `ERROR 1451 (23000)`
   - Invalid enrollment status (`'Pending'`): `ERROR 3819 (HY000)`
6. **`mysql/06_dcl.sql`** (`T15` / `SYSTEM-053`):
   - Created scoped `'rustdb_viewer'@'localhost'` with ephemeral session password (never logged or stored).
   - Executed `GRANT SELECT ON rustdb_reference.* TO 'rustdb_viewer'@'localhost'`.
   - Connected as `'rustdb_viewer'@'localhost'`: `SELECT CURRENT_USER()` returned `rustdb_viewer@localhost`; `SELECT` on `students` returned 8 rows; `INSERT` into `departments` failed with `ERROR 1142 (42000): INSERT command denied to user 'rustdb_viewer'@'localhost' for table 'departments'`.
   - Executed `REVOKE SELECT ON rustdb_reference.* FROM 'rustdb_viewer'@'localhost'`.
   - Reconnected as `'rustdb_viewer'@'localhost'`: `SELECT` on `students` failed with `ERROR 1142 (42000): SELECT command denied to user 'rustdb_viewer'@'localhost' for table 'students'`.
7. **`mysql/07_cleanup.sql`**: Exit 0. Dropped `rustdb_reference` and `'rustdb_viewer'@'localhost'`.

## 5. Live Browser QA Evidence

### 5.1 Native Mode (`http://127.0.0.1:3030`, backed by `NativeFileStore`)
- **Console / Page Errors:** 0 console errors, 0 uncaught page errors across 44 interactive steps.
- **SQL & Inspector:** Default `SELECT * FROM students;` returned 8 rows; Engine Inspector showed real token count, scanned count, disk-write indicator (`No`), parsed AST JSON, and `RUSTDB01` hex dump (`52 55 53 54 44 42 30 31 ...`).
- **Errors & Security:** Duplicate PK returned `primary_key_violation`; XSS test (`<img src=x onerror=alert(1)>`) rendered literally as plain text (`0` alerts); `i64::MAX` (`9223372036854775807`) and `i64::MIN` (`-9223372036854775808`) displayed without floating-point precision loss; Viewer role rejected `INSERT` (`403 permission_denied`).
- **Confirmation Dialog:** `DELETE` opened native `<dialog>`, `Cancel` kept data intact, `Confirm` executed and persisted cleanly.
- **University Records:** Linked Enrollments (10 rows), valid department creation, duplicate enrollment tuple (`409`), Department 1 delete RESTRICT (`409`), and cleanup delete all verified.
- **Themes & Responsive Viewports:** Dark default and Light theme toggle verified cleanly; desktop `1280x800`, mobile `390x844`, and narrow `320x640` had `0px` horizontal overflow (`scrollWidth <= innerWidth`) with working `Tables` drawer toggle.

### 5.2 Browser WebAssembly + IndexedDB Mode (`http://127.0.0.1:4173`, serving `dist/`)
- **WASM Asset Delivery:** `GET /wasm/rustdb_wasm_bg.wasm` returned `HTTP 200 OK`, `content-type: application/wasm`, `362,020` bytes.
- **Console / Page Errors:** 0 uncaught JS/WASM page errors (`GET /api/status` returned expected `404` on static server, triggering clean automatic switch to `Browser WASM (IndexedDB)` mode).
- **IndexedDB Reload Persistence (`SYSTEM-055`):** Inserted Department `9` (`WASM Persist Department`), observed snapshot growth (`2013` -> `2054` bytes), executed full `page.reload()`, ran `SELECT * FROM departments;`, and confirmed all 5 rows including Department `9` remained persisted.
- **Engine Parity (`SYSTEM-054`):** Confirmed duplicate PK rejection, Viewer AST `permission_denied`, exact `9223372036854775807` and `-9223372036854775808` round-trip, University Linked Enrollments (10 rows), Department 1 delete RESTRICT, and `Backup .rdb` download (`rustdb-browser-backup.rdb`).

### 5.3 Live Vercel Production Verification (`https://rustdb.vercel.app`, `T23` / `SYSTEM-059`)
- **Deployment:** Auto-deployed from `AlleyNawaz/RustDB` `main` (commit `d9f3784`, Vercel deployment `dpl_BVZGh8ahF5XwURbjUM9j1GioW3U7`, build time `3s`, status `Ready`).
- **HTTP & Console Health:** Initial load and full `page.reload()` returned HTTP `200` on all 6 assets (`/`, `/styles.css`, `/app.js`, `/transport.js`, `/wasm/rustdb_wasm.js`, `/wasm/rustdb_wasm_bg.wasm`), `0` `/api/status` 404 requests, `0` console errors, and `0` page errors.
- **Live SQL & Reload Persistence:** Loaded `Browser WASM (IndexedDB)` with seeded tables (`courses: 6`, `departments: 4`, `enrollments: 10`, `students: 8`), inserted Department `9` (`Vercel Live QA`, snapshot `2045` bytes), reloaded `https://rustdb.vercel.app`, ran `SELECT * FROM departments WHERE department_id = 9;`, and confirmed `9 | Vercel Live QA` remained persisted with live AST and `RUSTDB01` hex inspection.

## 6. Verified Screenshot Inventory

All screenshots in `docs/screenshots/` are direct captures from live execution:

1. `docs/screenshots/workbench_sql_dark.png` - Native Dark SQL workbench, schema viewer, results grid, AST & `RUSTDB01` hex inspector
2. `docs/screenshots/workbench_confirm_modal.png` - Destructive SQL `DELETE` confirmation dialog
3. `docs/screenshots/workbench_university_linked.png` - University Records linked enrollments view and enforcement boundary banner
4. `docs/screenshots/workbench_light_theme.png` - Light theme parity on University Records
5. `docs/screenshots/workbench_sql_light.png` - Light theme parity on SQL workbench
6. `docs/screenshots/workbench_mobile_390.png` - Mobile `390x844` responsive workbench layout
7. `docs/screenshots/workbench_wasm_playground.png` - Static Browser WASM (IndexedDB) mode showing Department `9` persisted after full page reload
