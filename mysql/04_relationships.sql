-- RustDB Independent MySQL Reference Relational JOIN Queries
-- Demonstrates native engine-level INNER JOIN across all four normalized tables,
-- directly comparable to RustDB's application-side linked enrollment view.

USE rustdb_reference;

SELECT
    e.enrollment_id,
    s.student_id,
    s.full_name AS student_name,
    sd.department_name AS student_department,
    c.course_id,
    c.course_title,
    c.credit_hours,
    cd.department_name AS course_department,
    e.semester,
    e.status
FROM enrollments e
INNER JOIN students s ON e.student_id = s.student_id
INNER JOIN departments sd ON s.department_id = sd.department_id
INNER JOIN courses c ON e.course_id = c.course_id
INNER JOIN departments cd ON c.department_id = cd.department_id
ORDER BY e.enrollment_id;

-- Department summary showing 1-to-many counts
SELECT
    d.department_id,
    d.department_name,
    COUNT(DISTINCT s.student_id) AS student_count,
    COUNT(DISTINCT c.course_id) AS course_count
FROM departments d
LEFT JOIN students s ON d.department_id = s.department_id
LEFT JOIN courses c ON d.department_id = c.department_id
GROUP BY d.department_id, d.department_name
ORDER BY d.department_id;
