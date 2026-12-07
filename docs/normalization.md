# Normalization Analysis (1NF to 3NF / BCNF)

This document formally verifies the University Records Management schema from unnormalized spreadsheets through First Normal Form (1NF), Second Normal Form (2NF), and Third Normal Form (3NF) using explicit functional dependencies and candidate keys.

## 1. Unnormalized Starting Problem

If university records were stored in a single flat sheet:

`UniversitySheet(student_id, full_name, email, department_id, department_name, course_list_and_semesters)`

That flat structure introduces three classic anomalies:
- **Insertion anomaly:** A new department or new course cannot be recorded until at least one student enrolls.
- **Update anomaly:** Renaming a department requires updating every student and course row repeating `department_name`, risking inconsistent spellings.
- **Deletion anomaly:** Deleting the last student enrollment in a course erases the course title and credit hours.

## 2. First Normal Form (1NF)

Requirement: Every attribute holds a single atomic value (no repeating groups or comma-separated course lists) and each table has an identifying key.

- Separating enrollments into one row per `(student, course, semester)` removes repeating groups.
- Every column in `departments`, `students`, `courses`, and `enrollments` stores a single scalar `INTEGER`, `TEXT`, or `BOOLEAN` value.

## 3. Functional Dependencies and Candidate Keys

Evaluated explicitly on each normalized relation:

1. **`departments(department_id, department_name)`**
   - Candidate keys: `{department_id}` (Primary Key) and `{department_name}` (enforced unique in `UniversityService` and MySQL `UNIQUE`).
   - Functional dependencies:
     - `department_id -> department_name`
     - `department_name -> department_id`

2. **`students(student_id, full_name, email, department_id)`**
   - Candidate keys: `{student_id}` (Primary Key) and `{email}` (enforced unique in `UniversityService` and MySQL `UNIQUE`).
   - Functional dependencies:
     - `student_id -> full_name, email, department_id`
     - `email -> student_id, full_name, department_id`

3. **`courses(course_id, course_title, credit_hours, department_id)`**
   - Candidate key: `{course_id}` (Primary Key).
   - Functional dependencies:
     - `course_id -> course_title, credit_hours, department_id`

4. **`enrollments(enrollment_id, student_id, course_id, semester, status)`**
   - Candidate keys: `{enrollment_id}` (surrogate Primary Key) and `{student_id, course_id, semester}` (natural composite candidate key enforced in `UniversityService` and MySQL `UNIQUE`).
   - Functional dependencies:
     - `enrollment_id -> student_id, course_id, semester, status`
     - `(student_id, course_id, semester) -> enrollment_id, status`

## 4. Second Normal Form (2NF)

Requirement: Relation is in 1NF and no non-prime attribute is partially dependent on any proper subset of a candidate key.

- In `departments`, `students`, and `courses`, all candidate keys are single-column attributes, so partial dependencies on a proper subset are impossible.
- In `enrollments`, the composite candidate key is `(student_id, course_id, semester)`. The only non-prime attribute is `status`. A student's status (`Enrolled`, `Completed`, `Withdrawn`) depends on the full triple `(student_id, course_id, semester)` (the same student can withdraw in Spring 2026 and complete the course in Fall 2026). Neither `student_id` alone, `course_id` alone, nor any pair determines `status`.
- Attributes that depended only on `student_id` (`full_name`, `email`) live in `students`, and attributes that depended only on `course_id` (`course_title`, `credit_hours`) live in `courses`. Therefore all four tables satisfy 2NF.

## 5. Third Normal Form (3NF) and BCNF Check

Requirement for 3NF: Relation is in 2NF and no non-prime attribute is transitively dependent on any candidate key.
Requirement for BCNF: For every non-trivial functional dependency `X -> Y`, `X` is a superkey.

- **`departments`:** Only determinants are `{department_id}` and `{department_name}`, both candidate keys (superkeys). Satisfies 3NF and BCNF.
- **`students`:** `department_name` was intentionally moved to `departments` rather than kept in `students`, eliminating the transitive dependency `student_id -> department_id -> department_name`. Every determinant (`{student_id}`, `{email}`) is a superkey. Satisfies 3NF and BCNF.
- **`courses`:** `department_name` lives in `departments`, eliminating `course_id -> department_id -> department_name`. Determinant `{course_id}` is a superkey. Satisfies 3NF and BCNF.
- **`enrollments`:** Both determinants (`{enrollment_id}` and `{student_id, course_id, semester}`) are superkeys. No student or course descriptive fields are duplicated here. Satisfies 3NF and BCNF.

## 6. Note on Enforcement Layer

Normalization is a logical design property. Enforcing the natural candidate keys (`departments.department_name`, `students.email`, `enrollments(student_id, course_id, semester)`) and foreign keys happens natively in MySQL InnoDB (`UNIQUE` and `FOREIGN KEY`) and in RustDB's `UniversityService` application layer (while RustDB's core engine always enforces the surrogate `PRIMARY KEY`, `NOT NULL`, and strict types even on raw SQL).
