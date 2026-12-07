-- RustDB Independent MySQL Reference Integrity Violation Checks
-- Each statement below is EXPECTED TO FAIL in MySQL InnoDB with strict SQL mode.
-- Run each statement individually (or with `mysql --force`) so subsequent checks still execute.

USE rustdb_reference;

-- 1. Duplicate PRIMARY KEY (Expected: Error 1062 Duplicate entry)
INSERT INTO departments (department_id, department_name)
VALUES (1, 'Duplicate ID Dept');

-- 2. Missing required NOT NULL value (Expected: Error 1048 Column cannot be null)
INSERT INTO students (student_id, full_name, email, department_id)
VALUES (199, NULL, 'nullname@example.invalid', 1);

-- 3. Duplicate UNIQUE email (Expected: Error 1062 Duplicate entry)
INSERT INTO students (student_id, full_name, email, department_id)
VALUES (198, 'Duplicate Email Demo', 'student101@example.invalid', 1);

-- 4. Orphan FOREIGN KEY on students.department_id (Expected: Error 1452 Cannot add or update a child row)
INSERT INTO students (student_id, full_name, email, department_id)
VALUES (197, 'Orphan Dept Demo', 'student197@example.invalid', 999);

-- 5. Orphan FOREIGN KEY on enrollments.student_id (Expected: Error 1452)
INSERT INTO enrollments (enrollment_id, student_id, course_id, semester, status)
VALUES (1999, 999, 201, 'Fall 2026', 'Enrolled');

-- 6. Duplicate composite UNIQUE (student_id, course_id, semester) (Expected: Error 1062)
INSERT INTO enrollments (enrollment_id, student_id, course_id, semester, status)
VALUES (1998, 101, 201, 'Fall 2026', 'Enrolled');

-- 7. Parent DELETE RESTRICT when child students/courses exist (Expected: Error 1451)
DELETE FROM departments WHERE department_id = 1;

-- 8. Parent UPDATE RESTRICT on referenced PK (Expected: Error 1451)
UPDATE students SET student_id = 901 WHERE student_id = 101;

-- 9. Domain CHECK constraint on status (Expected: Error 3819 Check constraint violated)
INSERT INTO enrollments (enrollment_id, student_id, course_id, semester, status)
VALUES (1997, 102, 202, 'Fall 2026', 'InvalidStatus');
