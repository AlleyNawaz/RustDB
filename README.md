# RustDB

RustDB is a lightweight relational database management system built from scratch in Rust as a semester project for GIE-321 Database Management Systems (Fall 2026).

It does not wrap SQLite, MySQL, PostgreSQL, or any third-party database engine. The SQL lexer, recursive-descent parser, abstract syntax tree (AST), schema validator, query executor, and binary file storage format are implemented directly in Rust.

## Scope and Status

RustDB is an educational prototype designed so every stage from SQL input to binary file storage can be inspected, tested, and explained clearly.

Core capabilities under active implementation:
- Original pure-Rust relational engine (`crates/engine`) with custom lexer, parser, typed AST, validator, executor, and `RUSTDB01` binary snapshot codec.
- Native file persistence using Rust `std::fs` and `std::io` with atomic temporary-file replacement, file syncing, advisory lock file protection, and verified snapshot backups.
- Strict data types (`INTEGER` as 64-bit signed integer, `TEXT` as UTF-8, `BOOLEAN`, and explicit `NULL` semantics) with `PRIMARY KEY` uniqueness and `NOT NULL` enforcement.
- Defined SQL subset: `CREATE TABLE`, `INSERT`, `SELECT` (`*` or column projection with optional simple `WHERE`), `UPDATE ... WHERE`, and `DELETE ... WHERE`.
- Command-line interface (`crates/cli`) with non-interactive commands and an interactive REPL.
- Local web database workbench (`crates/server` + `web/`) bound to `127.0.0.1` with table explorer, schema viewer, SQL editor, results grid, query/file inspector, and a University Records Management demonstration (`departments`, `students`, `courses`, `enrollments`).
- Independent MySQL reference implementation (`mysql/`) demonstrating equivalent DDL, DML, relational `INNER JOIN` queries, foreign keys, `UNIQUE` constraints, and DCL `GRANT`/`REVOKE` permissions.

## Explicit Limitations

RustDB is not a production database replacement. It intentionally omits full ANSI SQL, multi-writer concurrency, MVCC, write-ahead logging (WAL), crash-safe ACID transactions across multiple statements, B-tree query optimization, and real user authentication/SQL privilege enforcement.

## Quick Start

Exact build, test, CLI, server, and MySQL instructions are updated as each phase is verified. See [docs/PROGRESS.md](docs/PROGRESS.md) and [docs/TRACEABILITY.md](docs/TRACEABILITY.md) for current verification status.
