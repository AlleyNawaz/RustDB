-- RustDB Independent MySQL Reference Schema (DDL)
-- Targets ONLY the dedicated isolated schema `rustdb_reference`.
-- Does NOT drop existing databases automatically. Run on a clean test instance
-- or after running 07_cleanup.sql explicitly.

CREATE DATABASE IF NOT EXISTS rustdb_reference
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_0900_ai_ci;

USE rustdb_reference;

CREATE TABLE departments (
    department_id BIGINT PRIMARY KEY,
    department_name VARCHAR(150) NOT NULL UNIQUE,
    CONSTRAINT chk_departments_id_pos CHECK (department_id > 0)
) ENGINE=InnoDB;

CREATE TABLE students (
    student_id BIGINT PRIMARY KEY,
    full_name VARCHAR(200) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE,
    department_id BIGINT NOT NULL,
    CONSTRAINT chk_students_id_pos CHECK (student_id > 0),
    CONSTRAINT fk_students_department
        FOREIGN KEY (department_id) REFERENCES departments(department_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE courses (
    course_id BIGINT PRIMARY KEY,
    course_title VARCHAR(200) NOT NULL,
    credit_hours BIGINT NOT NULL,
    department_id BIGINT NOT NULL,
    CONSTRAINT chk_courses_id_pos CHECK (course_id > 0),
    CONSTRAINT chk_courses_credits CHECK (credit_hours BETWEEN 1 AND 6),
    CONSTRAINT fk_courses_department
        FOREIGN KEY (department_id) REFERENCES departments(department_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE enrollments (
    enrollment_id BIGINT PRIMARY KEY,
    student_id BIGINT NOT NULL,
    course_id BIGINT NOT NULL,
    semester VARCHAR(50) NOT NULL,
    status VARCHAR(30) NOT NULL,
    CONSTRAINT chk_enrollments_id_pos CHECK (enrollment_id > 0),
    CONSTRAINT chk_enrollments_status CHECK (status IN ('Enrolled', 'Completed', 'Withdrawn')),
    CONSTRAINT uq_enrollments_student_course_sem UNIQUE (student_id, course_id, semester),
    CONSTRAINT fk_enrollments_student
        FOREIGN KEY (student_id) REFERENCES students(student_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_enrollments_course
        FOREIGN KEY (course_id) REFERENCES courses(course_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
