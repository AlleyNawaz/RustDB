# RustDB Requirements Traceability Matrix

Maps every mandatory requirement (R01-R20) from the Group 7 DBMS Project Proposal (11 November 2026) and project workflow to actual implementation files, tests, status, and evidence.

| Req | Proposal Reference | Summary | Implementation Files / Functions | Acceptance Tests | Status | Evidence |
|---|---|---|---|---|---|---|
| R01 | Sec 1, 3, 10 (pp. 2, 5) | Original Rust relational engine with Cargo (no SQLite/MySQL/external DB wrapper) | `Cargo.toml`, `crates/engine/src/*` | T01-T11, T19 | In progress | Pending build |
| R02 | Sec 5 (p. 3) | Create/open local DB, list tables, inspect schema | `crates/engine/src/storage.rs`, `catalog.rs`, `crates/cli/src/main.rs` | T01, T02 | Pending | Pending |
| R03 | Sec 3, 9, 10 (pp. 2, 5) | Original lexer, recursive-descent parser, typed AST | `crates/engine/src/lexer.rs`, `ast.rs`, `parser.rs` | T08, CORE-001..084 | Pending | Pending |
| R04 | Sec 5, 13 (pp. 3, 7) | CREATE TABLE and schema definition validation | `crates/engine/src/parser.rs`, `validate.rs`, `executor.rs` | T02, CORE-027..035 | Pending | Pending |
| R05 | Sec 5, 13 (pp. 3, 7) | INSERT with types, required values, positional and column-mapped forms | `crates/engine/src/validate.rs`, `executor.rs` | T03, CORE-036..060 | Pending | Pending |
| R06 | Sec 5, 13 (pp. 3, 7) | SELECT `*` and chosen columns with optional simple WHERE | `crates/engine/src/executor.rs` | T04, CORE-001..026 | Pending | Pending |
| R07 | Sec 5, 13 (pp. 3, 7) | UPDATE matching records with required simple WHERE | `crates/engine/src/executor.rs` | T05, CORE-061..071 | Pending | Pending |
| R08 | Sec 5, 13 (pp. 3, 7) | DELETE matching records with required WHERE; GUI confirmation | `crates/engine/src/executor.rs`, `web/app.js` | T06, CORE-072..075, SYSTEM-044..045 | Pending | Pending |
| R09 | Sec 6 (p. 4) | INTEGER (i64), TEXT (UTF-8), BOOLEAN, explicit NULL semantics | `crates/engine/src/types.rs`, `validate.rs`, `executor.rs` | T03, T04, T07 | Pending | Pending |
| R10 | Sec 5, 13 (pp. 3, 7) | PK uniqueness + implicit NOT NULL; NOT NULL; no invalid writes | `crates/engine/src/validate.rs`, `executor.rs` | T05, T07, CORE-049..052, CORE-065..067 | Pending | Pending |
| R11 | Sec 5, 8.3, 13 (pp. 3, 4, 7) | Original binary disk format persistent across process restart | `crates/engine/src/codec.rs`, `storage.rs` | T09, T10, T11, STORAGE-001..035 | Pending | Pending |
| R12 | Sec 5, 9, 13 (pp. 3, 5, 7) | Workbench GUI: explorer, SQL editor, results grid, schema viewer, errors | `crates/server/src/main.rs`, `web/*` | T16, T18, GUI-001..084 | Pending | Pending |
| R13 | Sec 7, 13 (pp. 4, 7) | University demo (departments, students, courses, enrollments), linked view, roles | `crates/engine/src/service.rs`, `crates/server/src/main.rs`, `web/*` | T13, T16, T17, SYSTEM-036..043 | Pending | Pending |
| R14 | Sec 7, 8, 9 (pp. 4-5) | Conceptual ERD, logical schema + 3NF normalization, physical format, 3-tier architecture | `docs/erd.md`, `docs/normalization.md`, `docs/storage-format.md`, `docs/architecture.md` | T20 | Pending | Pending |
| R15 | Sec 5, 7, 13 (pp. 3, 4, 7) | Equivalent MySQL schema, constraints, CRUD, DCL GRANT/REVOKE with isolated accounts | `mysql/01_schema.sql`..`07_cleanup.sql`, `docs/mysql-comparison.md` | T14, T15, SYSTEM-050..053 | Pending | Pending |
| R16 | Sec 7, 13 (pp. 4, 7) | Relationship demo in both systems; explicit app-side vs engine-level enforcement boundary | `crates/engine/src/service.rs`, `mysql/04_relationships.sql`, `docs/mysql-comparison.md` | T13, T14 | Pending | Pending |
| R17 | Sec 4, 15 (pp. 3, 7) | Backup and verified restore/reopen workflow with reproducible instructions | `crates/engine/src/storage.rs`, `crates/cli/src/main.rs` | T12, STORAGE-031..033 | Pending | Pending |
| R18 | Sec 12, 13 (pp. 6, 7) | Unit, integration, E2E tests covering DDL, CRUD, constraints, persistence, DCL, GUI | `crates/*/tests/*`, `docs/testing-report.md` | T01-T24 | Pending | Pending |
| R19 | Sec 12, 14 (pp. 6, 7) | Report, source, schema, scripts, real screenshots, limitations, demo, viva guide, ZIP | `docs/*`, private submission directory (outside public repo) | T19, T20, T24 | Pending | Pending |
| R20 | User workflow | Continuous meaningful Conventional Commits and verified pushes to `AlleyNawaz/RustDB` | Git history on `main` | T21 | In progress | Remote confirmed |
