# MySQL Reference Implementation (`rustdb_reference`)

This directory contains an independent MySQL reference implementation of the RustDB University Records Management schema. It is used strictly for academic comparison (DDL, DML, `INNER JOIN` relationships, engine-level `FOREIGN KEY` / `UNIQUE` / `CHECK` constraints, and DCL `GRANT` / `REVOKE`).

**Independence guarantee:** RustDB never connects to, wraps, or depends on MySQL at compile time or runtime. RustDB runs identically when MySQL is stopped or uninstalled.

## Files

| Script | Purpose | Repeat Policy |
|---|---|---|
| `01_schema.sql` | Creates dedicated `rustdb_reference` database and 4 InnoDB tables with PK, FK (`ON DELETE/UPDATE RESTRICT`), `UNIQUE`, and `CHECK` constraints | Run on a clean instance or after explicit `07_cleanup.sql` |
| `02_seed.sql` | Inserts the identical synthetic dataset as `examples/university.rsql` (4 departments, 8 students, 6 courses, 10 enrollments) | Run once after `01_schema.sql` |
| `03_crud.sql` | Demonstrates `SHOW TABLES`, `DESCRIBE`, `SHOW CREATE TABLE`, and CRUD (`INSERT`, `SELECT`, `UPDATE`, `DELETE`) | Idempotent cleanup at end of script |
| `04_relationships.sql` | Demonstrates multi-table `INNER JOIN` and `LEFT JOIN` counts across all four tables | Read-only |
| `05_integrity_checks.sql` | Documents 9 intentionally failing constraint checks (PK, NOT NULL, UNIQUE, FK RESTRICT, CHECK) | Run with `--force` or individually to inspect each error |
| `06_dcl.sql` | Scoped least-privilege DCL (`GRANT SELECT` and `REVOKE SELECT`) for `'rustdb_viewer'@'localhost'` | Substitute `__VIEWER_PASSWORD__` locally at runtime |
| `07_cleanup.sql` | Removes only `'rustdb_viewer'@'localhost'` and `rustdb_reference` | Explicit manual reset |

## Safe Isolated Execution

Never point these scripts at a production database or a shared personal database. Use a local test MySQL server (or a temporary isolated `mysqld` directory on an alternate localhost port):

```bash
# 1. Schema and synthetic seed
mysql -h 127.0.0.1 -P 3306 -u root -p < mysql/01_schema.sql
mysql -h 127.0.0.1 -P 3306 -u root -p < mysql/02_seed.sql

# 2. CRUD and relational JOIN queries
mysql -h 127.0.0.1 -P 3306 -u root -p < mysql/03_crud.sql
mysql -h 127.0.0.1 -P 3306 -u root -p < mysql/04_relationships.sql

# 3. Integrity checks (each statement intentionally violates a constraint)
mysql -h 127.0.0.1 -P 3306 -u root -p --force < mysql/05_integrity_checks.sql

# 4. DCL test (provide a temporary password via environment variable, never committed)
read -s -p "Temporary viewer password: " RUSTDB_VIEWER_PASSWORD; echo
sed "s/__VIEWER_PASSWORD__/${RUSTDB_VIEWER_PASSWORD}/g" mysql/06_dcl.sql \
  | mysql -h 127.0.0.1 -P 3306 -u root -p
```

See `docs/mysql-comparison.md` for actual verified execution outputs, version details, and behavioral differences between RustDB and MySQL.
