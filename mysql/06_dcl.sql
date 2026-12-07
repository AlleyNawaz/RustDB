-- RustDB Independent MySQL Reference DCL (GRANT / REVOKE) Demonstration Template
-- Replace __VIEWER_PASSWORD__ at runtime via a local interactive session or env-substituted pipe.
-- NEVER commit real passwords into this file or repository history.
-- Grants are strictly scoped to `rustdb_reference.*` on `'localhost'` only (no global privileges, no '%').

-- Step 1 (as local admin): Create isolated least-privilege viewer account
CREATE USER IF NOT EXISTS 'rustdb_viewer'@'localhost' IDENTIFIED BY '__VIEWER_PASSWORD__';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'rustdb_viewer'@'localhost';
GRANT SELECT ON rustdb_reference.* TO 'rustdb_viewer'@'localhost';
FLUSH PRIVILEGES;

-- Verify exact grants for the scoped account
SHOW GRANTS FOR 'rustdb_viewer'@'localhost';

-- Step 2 (connect as 'rustdb_viewer'@'localhost'):
--   SELECT CURRENT_USER();                                       -> 'rustdb_viewer'@'localhost'
--   SELECT student_id, full_name FROM rustdb_reference.students; -> SUCCEEDS (8 rows)
--   INSERT INTO rustdb_reference.departments VALUES (99, 'No');  -> DENIED (ERROR 1142 INSERT command denied)

-- Step 3 (as local admin): Revoke SELECT privilege
--   REVOKE SELECT ON rustdb_reference.* FROM 'rustdb_viewer'@'localhost';
--   FLUSH PRIVILEGES;
--   SHOW GRANTS FOR 'rustdb_viewer'@'localhost';

-- Step 4 (reconnect as 'rustdb_viewer'@'localhost'):
--   SELECT student_id, full_name FROM rustdb_reference.students; -> DENIED (ERROR 1142 SELECT command denied)
