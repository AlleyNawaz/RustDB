-- RustDB Independent MySQL Reference Synthetic Seed Data
-- Matches examples/university.rsql row-for-row with parent tables populated first.
-- All names and @example.invalid emails are strictly synthetic.

USE rustdb_reference;

INSERT INTO departments (department_id, department_name) VALUES
    (1, 'Geoinformatics Engineering'),
    (2, 'Computer Science'),
    (3, 'Civil Engineering'),
    (4, 'Environmental Sciences');

INSERT INTO students (student_id, full_name, email, department_id) VALUES
    (101, 'Amina Tariq', 'student101@example.invalid', 1),
    (102, 'Bilal Hassan', 'student102@example.invalid', 1),
    (103, 'Sana Malik', 'student103@example.invalid', 2),
    (104, 'Usman Qureshi', 'student104@example.invalid', 2),
    (105, 'Hira Siddiqui', 'student105@example.invalid', 3),
    (106, 'Zainab Farrukh', 'student106@example.invalid', 3),
    (107, 'Hamza Javed', 'student107@example.invalid', 4),
    (108, 'Nadia Kamran', 'student108@example.invalid', 1);

INSERT INTO courses (course_id, course_title, credit_hours, department_id) VALUES
    (201, 'Database Management Systems', 3, 1),
    (202, 'Spatial Data Structures', 3, 1),
    (203, 'Operating Systems', 4, 2),
    (204, 'Data Structures and Algorithms', 3, 2),
    (205, 'Structural Mechanics', 3, 3),
    (206, 'Environmental Monitoring', 3, 4);

INSERT INTO enrollments (enrollment_id, student_id, course_id, semester, status) VALUES
    (1001, 101, 201, 'Fall 2026', 'Enrolled'),
    (1002, 101, 202, 'Fall 2026', 'Enrolled'),
    (1003, 102, 201, 'Fall 2026', 'Enrolled'),
    (1004, 103, 203, 'Fall 2026', 'Enrolled'),
    (1005, 103, 204, 'Spring 2026', 'Completed'),
    (1006, 104, 201, 'Fall 2026', 'Enrolled'),
    (1007, 105, 205, 'Fall 2026', 'Enrolled'),
    (1008, 106, 205, 'Spring 2026', 'Completed'),
    (1009, 107, 206, 'Fall 2026', 'Enrolled'),
    (1010, 108, 202, 'Fall 2026', 'Withdrawn');
