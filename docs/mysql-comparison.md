# MySQL Reference Comparison and Verification Results

This document records the actual execution of the independent MySQL reference scripts (`mysql/01_schema.sql` through `mysql/07_cleanup.sql`) and compares MySQL behavior against RustDB on the same synthetic University Records Management dataset.

## 1. Tested Environment

- **Date verified:** 7 December 2026
- **MySQL version:** `26.10.0` (Homebrew `mysqld` on macOS arm64, executed in an isolated temporary directory on `127.0.0.1:3317` with dedicated socket so existing host data in `/opt/homebrew/var/mysql` remained untouched)
- **MySQL `sql_mode`:** `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION`
- **RustDB independence:** RustDB compiled and passed all unit, integration, and CLI tests while the system Homebrew `mysql` service was stopped (`brew services list` showed `mysql stopped`).

## 2. Actual Execution Results

### 2.1 DDL and Seed (`01_schema.sql`, `02_seed.sql`)

- `01_schema.sql` exited `0`, creating `rustdb_reference` with `courses`, `departments`, `enrollments`, and `students` on `ENGINE=InnoDB`.
- `02_seed.sql` exited `0`, loading 4 departments, 8 synthetic students, 6 courses, and 10 enrollments identical to `examples/university.rsql`.

### 2.2 Equivalent CRUD Comparison (`03_crud.sql` vs RustDB)

| Operation | MySQL (`rustdb_reference`) Actual Result | RustDB Actual Result | Equivalence |
|---|---|---|---|
| `SHOW TABLES` / `.tables` | `courses`, `departments`, `enrollments`, `students` | `courses`, `departments`, `enrollments`, `students` | Exact match |
| `INSERT` student `109` & enrollment `1011` | 1 row inserted into each table | 1 row inserted into each table | Exact match |
| `SELECT student_id, full_name, department_id FROM students WHERE department_id = 2` | `103 / Sana Malik / 2`, `104 / Usman Qureshi / 2`, `109 / Tariq Mahmood / 2` | `103 / Sana Malik / 2`, `104 / Usman Qureshi / 2`, `109 / Tariq Mahmood / 2` | Exact match |
| `UPDATE students SET full_name = 'Tariq M. Demo' WHERE student_id = 109` | Updated 1 row; subsequent SELECT returns `Tariq M. Demo` | Updated 1 matching row; subsequent SELECT returns `Tariq M. Demo` | Exact match |
| `DELETE` enrollment `1011`, then student `109` | Deleted 1 row each; subsequent SELECT returns 0 rows | Deleted 1 row each; subsequent SELECT returns 0 rows | Exact match |

### 2.3 Relational JOIN (`04_relationships.sql` vs RustDB Linked View)

- MySQL executed a 5-table `INNER JOIN` (`enrollments` joined with `students`, `courses`, and two aliases of `departments`) returning all 10 synthetic enrollments with student names, course titles, credit hours, and both student and course department names.
- RustDB's `UniversityService::list_linked_enrollments` executes four genuine `SELECT` queries against the RustDB engine and maps the same 10 linked records at the application layer, clearly labeled as an application-side join rather than SQL `INNER JOIN`.

### 2.4 Integrity Constraint Verification (`05_integrity_checks.sql`)

All 9 intentional constraint violations failed as expected in MySQL `26.10.0`:

| # | Test Case | MySQL Actual Error | RustDB Behavior and Layer |
|---|---|---|---|
| 1 | Duplicate PK (`departments.department_id = 1`) | `ERROR 1062 (23000): Duplicate entry '1' for key 'departments.PRIMARY'` | Rejected by **RustDB engine** (`primary_key_violation`) |
| 2 | `NULL` in required `students.full_name` | `ERROR 1048 (23000): Column 'full_name' cannot be null` | Rejected by **RustDB engine** (`not_null_violation`) |
| 3 | Duplicate `students.email` | `ERROR 1062 (23000): Duplicate entry 'student101@example.invalid' for key 'students.email'` | Rejected by **application service** (`UniversityService`); raw SQL does not enforce `UNIQUE` |
| 4 | Orphan `students.department_id = 999` | `ERROR 1452 (23000): foreign key constraint fails (fk_students_department)` | Rejected by **application service** (`UniversityService`); raw SQL does not enforce FK |
| 5 | Orphan `enrollments.student_id = 999` | `ERROR 1452 (23000): foreign key constraint fails (fk_enrollments_student)` | Rejected by **application service** (`UniversityService`); linked view flags raw-SQL orphans |
| 6 | Duplicate `(101, 201, 'Fall 2026')` enrollment | `ERROR 1062 (23000): Duplicate entry '101-201-Fall 2026' for key 'enrollments.uq_enrollments_student_course_sem'` | Rejected by **application service** (`UniversityService`) |
| 7 | `DELETE FROM departments WHERE department_id = 1` (children exist) | `ERROR 1451 (23000): Cannot delete or update a parent row (fk_students_department)` | Rejected by **application service** (`UniversityService`) |
| 8 | `UPDATE students SET student_id = 901 WHERE student_id = 101` (children exist) | `ERROR 1451 (23000): Cannot delete or update a parent row (fk_enrollments_student)` | Rejected by **application service** (`UniversityService`) |
| 9 | Invalid status `'InvalidStatus'` | `ERROR 3819 (HY000): Check constraint 'chk_enrollments_status' is violated.` | Rejected by **application service** (`UniversityService`) |

### 2.5 DCL Verification (`06_dcl.sql` and `07_cleanup.sql`, Test T15 / SYSTEM-053)

Executed with an ephemeral runtime-only password (never committed or logged) for scoped account `'rustdb_viewer'@'localhost'`:

1. **Grant:** `GRANT SELECT ON rustdb_reference.* TO 'rustdb_viewer'@'localhost';`
   - `SHOW GRANTS FOR 'rustdb_viewer'@'localhost'` confirmed strictly:
     - `GRANT USAGE ON *.* TO 'rustdb_viewer'@'localhost'`
     - `GRANT SELECT ON rustdb_reference.* TO 'rustdb_viewer'@'localhost'`
2. **Viewer verification before revoke:**
   - `SELECT CURRENT_USER()` returned `rustdb_viewer@localhost`.
   - `SELECT student_id, full_name FROM rustdb_reference.students ORDER BY student_id` succeeded (8 rows).
   - `INSERT INTO rustdb_reference.departments VALUES (99, 'Unauthorized Dept')` failed with:
     `ERROR 1142 (42000): INSERT command denied to user 'rustdb_viewer'@'localhost' for table 'departments'`
3. **Revoke:** `REVOKE SELECT ON rustdb_reference.* FROM 'rustdb_viewer'@'localhost'; FLUSH PRIVILEGES;`
   - `SHOW GRANTS` confirmed `SELECT` was removed (only `GRANT USAGE ON *.*` remained).
4. **Viewer verification after revoke (fresh connection):**
   - `SELECT student_id, full_name FROM rustdb_reference.students` failed with:
     `ERROR 1142 (42000): SELECT command denied to user 'rustdb_viewer'@'localhost' for table 'students'`
5. **Cleanup (`07_cleanup.sql`):**
   - Removed `'rustdb_viewer'@'localhost'` and `rustdb_reference`; verified `SHOW DATABASES LIKE 'rustdb_reference'` and `mysql.user` lookup returned zero rows.

## 3. Documented Behavioral Differences

1. **Type coercion:** RustDB strictly rejects `WHERE id = '1'` or inserting integer `2` into a `BOOLEAN` column (`type_mismatch`). MySQL performs implicit string-to-number coercion in comparisons and aliases `BOOLEAN` to `TINYINT(1)` where integers `0` and `1` are stored numerically.
2. **Text collation:** RustDB compares `TEXT` with exact case-sensitive UTF-8 scalar ordering (`'Beta' != 'beta'`). MySQL `utf8mb4_0900_ai_ci` defaults to case-insensitive equality (`'Beta' = 'beta'`).
3. **Backslash escaping:** RustDB treats `\` inside single quotes as a literal character (standard SQL `''` apostrophe escaping). MySQL treats `\` as an escape prefix unless `NO_BACKSLASH_ESCAPES` is enabled.
4. **UPDATE affected rows:** RustDB reports matched rows (including no-op updates where the value did not change); MySQL clients may report either matched rows or changed rows depending on `CLIENT_FOUND_ROWS`.
5. **Foreign keys, `UNIQUE`, `CHECK`, and `INNER JOIN`:** Enforced natively inside MySQL InnoDB; in RustDB P0 these are implemented explicitly in the Rust `UniversityService` layer (except `PRIMARY KEY`, `NOT NULL`, and strict column types, which are enforced inside the RustDB core engine).
6. **Privileges (DCL):** MySQL enforces real user authentication and database-level `GRANT`/`REVOKE`. RustDB does not implement SQL authentication or DCL; the local workbench provides an explicitly labeled educational role simulation (`Viewer` / `Editor` / `Admin`) checked against parsed AST statement kinds.
