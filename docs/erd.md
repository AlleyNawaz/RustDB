# University Records Management ERD and Data Dictionary

This document defines the conceptual ERD, logical relational schema, and data dictionary for the RustDB University Records Management demonstration (`departments`, `students`, `courses`, `enrollments`).

All records seeded into RustDB and the MySQL reference database are strictly synthetic. No real student identities or university records are stored.

## 1. Conceptual Entity-Relationship Diagram

Four domain entities model core academic records:
- **Department** (1) to **Student** (0..N): A department may have zero or many students; each student belongs to exactly one department.
- **Department** (1) to **Course** (0..N): A department may offer zero or many courses; each course is offered by exactly one department.
- **Student** (1) to **Enrollment** (0..N) and **Course** (1) to **Enrollment** (0..N): `Enrollment` resolves the many-to-many relationship between `Student` and `Course` per academic semester.

```mermaid
erDiagram
    DEPARTMENT ||--o{ STUDENT : "enrolls in major"
    DEPARTMENT ||--o{ COURSE : "offers"
    STUDENT ||--o{ ENROLLMENT : "registers"
    COURSE ||--o{ ENROLLMENT : "includes"

    DEPARTMENT {
        INTEGER department_id PK
        TEXT department_name "NOT NULL, UNIQUE (app/MySQL)"
    }

    STUDENT {
        INTEGER student_id PK
        TEXT full_name "NOT NULL"
        TEXT email "NOT NULL, UNIQUE (app/MySQL)"
        INTEGER department_id FK "NOT NULL"
    }

    COURSE {
        INTEGER course_id PK
        TEXT course_title "NOT NULL"
        INTEGER credit_hours "NOT NULL, 1..6"
        INTEGER department_id FK "NOT NULL"
    }

    ENROLLMENT {
        INTEGER enrollment_id PK
        INTEGER student_id FK "NOT NULL"
        INTEGER course_id FK "NOT NULL"
        TEXT semester "NOT NULL"
        TEXT status "NOT NULL (Enrolled/Completed/Withdrawn)"
    }
```

## 2. Logical Relational Schema

Canonical plural lowercase table names are used consistently across RustDB (`examples/university.rsql`) and the independent MySQL reference (`mysql/01_schema.sql`):

- `departments(department_id [PK], department_name [NOT NULL, UNIQUE])`
- `students(student_id [PK], full_name [NOT NULL], email [NOT NULL, UNIQUE], department_id [NOT NULL, FK -> departments.department_id])`
- `courses(course_id [PK], course_title [NOT NULL], credit_hours [NOT NULL], department_id [NOT NULL, FK -> departments.department_id])`
- `enrollments(enrollment_id [PK], student_id [NOT NULL, FK -> students.student_id], course_id [NOT NULL, FK -> courses.course_id], semester [NOT NULL], status [NOT NULL], UNIQUE(student_id, course_id, semester))`

## 3. Complete Data Dictionary (with Enforcement Layer)

| Table | Column | RustDB Type | MySQL Type | Nullable | Key / Relationship | Validation Rule | RustDB Enforcement Layer | MySQL Enforcement Layer |
|---|---|---|---|---|---|---|---|---|
| `departments` | `department_id` | `INTEGER` (i64) | `BIGINT` | NO | `PRIMARY KEY` | Unique, non-null, `> 0` | Engine (PK/type/non-null) + App (`> 0`) | Engine (PK + `CHECK`) |
| `departments` | `department_name` | `TEXT` (UTF-8) | `VARCHAR(150)` | NO | Candidate key (`UNIQUE`) | Non-blank, unique name | Engine (`NOT NULL`/type) + App (non-blank, unique) | Engine (`NOT NULL` + `UNIQUE`) |
| `students` | `student_id` | `INTEGER` (i64) | `BIGINT` | NO | `PRIMARY KEY` | Unique, non-null, `> 0` | Engine (PK/type/non-null) + App (`> 0`) | Engine (PK + `CHECK`) |
| `students` | `full_name` | `TEXT` (UTF-8) | `VARCHAR(200)` | NO | Attribute | Non-blank text | Engine (`NOT NULL`/type) + App (non-blank) | Engine (`NOT NULL`) |
| `students` | `email` | `TEXT` (UTF-8) | `VARCHAR(254)` | NO | Candidate key (`UNIQUE`) | Valid email syntax, unique | Engine (`NOT NULL`/type) + App (syntax, unique) | Engine (`NOT NULL` + `UNIQUE`) |
| `students` | `department_id` | `INTEGER` (i64) | `BIGINT` | NO | `FK -> departments.department_id` | Must reference existing department; parent delete/PK change restricted | Engine (`NOT NULL`/type) + App (`UniversityService` FK & RESTRICT) | Engine (`FOREIGN KEY ... ON DELETE RESTRICT ON UPDATE RESTRICT`) |
| `courses` | `course_id` | `INTEGER` (i64) | `BIGINT` | NO | `PRIMARY KEY` | Unique, non-null, `> 0` | Engine (PK/type/non-null) + App (`> 0`) | Engine (PK + `CHECK`) |
| `courses` | `course_title` | `TEXT` (UTF-8) | `VARCHAR(200)` | NO | Attribute | Non-blank text | Engine (`NOT NULL`/type) + App (non-blank) | Engine (`NOT NULL`) |
| `courses` | `credit_hours` | `INTEGER` (i64) | `BIGINT` | NO | Attribute | Integer in `1..=6` | Engine (`NOT NULL`/type) + App (`1..=6`) | Engine (`NOT NULL` + `CHECK`) |
| `courses` | `department_id` | `INTEGER` (i64) | `BIGINT` | NO | `FK -> departments.department_id` | Must reference existing department; parent delete/PK change restricted | Engine (`NOT NULL`/type) + App (`UniversityService` FK & RESTRICT) | Engine (`FOREIGN KEY ... ON DELETE RESTRICT ON UPDATE RESTRICT`) |
| `enrollments` | `enrollment_id` | `INTEGER` (i64) | `BIGINT` | NO | `PRIMARY KEY` | Unique, non-null, `> 0` | Engine (PK/type/non-null) + App (`> 0`) | Engine (PK + `CHECK`) |
| `enrollments` | `student_id` | `INTEGER` (i64) | `BIGINT` | NO | `FK -> students.student_id` | Must reference existing student; part of composite uniqueness | Engine (`NOT NULL`/type) + App (`UniversityService`) | Engine (`FOREIGN KEY ... RESTRICT` + `UNIQUE`) |
| `enrollments` | `course_id` | `INTEGER` (i64) | `BIGINT` | NO | `FK -> courses.course_id` | Must reference existing course; part of composite uniqueness | Engine (`NOT NULL`/type) + App (`UniversityService`) | Engine (`FOREIGN KEY ... RESTRICT` + `UNIQUE`) |
| `enrollments` | `semester` | `TEXT` (UTF-8) | `VARCHAR(50)` | NO | Part of `UNIQUE(student_id, course_id, semester)` | Non-blank term label (e.g. `Fall 2026`) | Engine (`NOT NULL`/type) + App (non-blank, tuple uniqueness) | Engine (`NOT NULL` + `UNIQUE`) |
| `enrollments` | `status` | `TEXT` (UTF-8) | `VARCHAR(30)` | NO | Domain attribute | One of `Enrolled`, `Completed`, `Withdrawn` | Engine (`NOT NULL`/type) + App (status set) | Engine (`NOT NULL` + `CHECK`) |

## 4. Physical Mapping Summary

- **RustDB physical representation:** All four tables and their catalog definitions are encoded in deterministic alphabetical table order inside a single `RUSTDB01` v1 binary snapshot file (see [docs/storage-format.md](storage-format.md)).
- **MySQL physical representation:** Mapped to four `InnoDB` tables inside dedicated database `rustdb_reference` using `utf8mb4` / `utf8mb4_0900_ai_ci` with primary indexes, secondary unique indexes, and foreign-key indexes.
