-- RustDB Independent MySQL Reference Cleanup Script
-- Run ONLY when you explicitly want to remove the dedicated `rustdb_reference` test schema
-- and the isolated project-created `'rustdb_viewer'@'localhost'` test account.
-- Does not touch any other database or user account.

DROP USER IF EXISTS 'rustdb_viewer'@'localhost';
DROP DATABASE IF EXISTS rustdb_reference;
FLUSH PRIVILEGES;
