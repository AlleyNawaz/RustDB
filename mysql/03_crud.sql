-- RustDB Independent MySQL Reference CRUD and Metadata Inspection
-- Demonstrates equivalent DML operations matching the supported RustDB SQL subset.

USE rustdb_reference;

-- Schema inspection (DDL verification)
SHOW TABLES;
DESCRIBE departments;
DESCRIBE students;
DESCRIBE courses;
DESCRIBE enrollments;
SHOW CREATE TABLE enrollments;

-- INSERT a synthetic student and enrollment
INSERT INTO students (student_id, full_name, email, department_id)
VALUES (109, 'Tariq Mahmood', 'student109@example.invalid', 2);

INSERT INTO enrollments (enrollment_id, student_id, course_id, semester, status)
VALUES (1011, 109, 204, 'Fall 2026', 'Enrolled');

-- SELECT all and projected columns with WHERE
SELECT student_id, full_name, department_id
FROM students
WHERE department_id = 2
ORDER BY student_id;

-- UPDATE matching row
UPDATE students
SET full_name = 'Tariq M. Demo'
WHERE student_id = 109;

SELECT student_id, full_name FROM students WHERE student_id = 109;

-- DELETE disposable test enrollment, then disposable student (child before parent)
DELETE FROM enrollments WHERE enrollment_id = 1011;
DELETE FROM students WHERE student_id = 109;

SELECT student_id, full_name FROM students WHERE student_id = 109;
