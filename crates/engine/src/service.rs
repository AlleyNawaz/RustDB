use crate::error::{DbError, ErrorKind};
use crate::executor::{DemoRole, Engine, QueryResult};
use crate::storage::StorageBackend;
use crate::types::{Value, sql_quote_text};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Allowed enrollment statuses enforced by the application management workflow.
pub const ALLOWED_ENROLLMENT_STATUSES: [&str; 3] = ["Enrolled", "Completed", "Withdrawn"];

/// Full synthetic University Records Management seed script (4 departments, 8 students,
/// 6 courses, 10 enrollments). All names and emails are strictly synthetic.
pub const UNIVERSITY_SEED_SQL: &str = r#"
-- RustDB University Records Management Synthetic Seed
CREATE TABLE departments (department_id INTEGER PRIMARY KEY, department_name TEXT NOT NULL);
CREATE TABLE students (student_id INTEGER PRIMARY KEY, full_name TEXT NOT NULL, email TEXT NOT NULL, department_id INTEGER NOT NULL);
CREATE TABLE courses (course_id INTEGER PRIMARY KEY, course_title TEXT NOT NULL, credit_hours INTEGER NOT NULL, department_id INTEGER NOT NULL);
CREATE TABLE enrollments (enrollment_id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL, course_id INTEGER NOT NULL, semester TEXT NOT NULL, status TEXT NOT NULL);

INSERT INTO departments VALUES (1, 'Geoinformatics Engineering');
INSERT INTO departments VALUES (2, 'Computer Science');
INSERT INTO departments VALUES (3, 'Civil Engineering');
INSERT INTO departments VALUES (4, 'Environmental Sciences');

INSERT INTO students VALUES (101, 'Amina Tariq', 'student101@example.invalid', 1);
INSERT INTO students VALUES (102, 'Bilal Hassan', 'student102@example.invalid', 1);
INSERT INTO students VALUES (103, 'Sana Malik', 'student103@example.invalid', 2);
INSERT INTO students VALUES (104, 'Usman Qureshi', 'student104@example.invalid', 2);
INSERT INTO students VALUES (105, 'Hira Siddiqui', 'student105@example.invalid', 3);
INSERT INTO students VALUES (106, 'Zainab Farrukh', 'student106@example.invalid', 3);
INSERT INTO students VALUES (107, 'Hamza Javed', 'student107@example.invalid', 4);
INSERT INTO students VALUES (108, 'Nadia Kamran', 'student108@example.invalid', 1);

INSERT INTO courses VALUES (201, 'Database Management Systems', 3, 1);
INSERT INTO courses VALUES (202, 'Spatial Data Structures', 3, 1);
INSERT INTO courses VALUES (203, 'Operating Systems', 4, 2);
INSERT INTO courses VALUES (204, 'Data Structures and Algorithms', 3, 2);
INSERT INTO courses VALUES (205, 'Structural Mechanics', 3, 3);
INSERT INTO courses VALUES (206, 'Environmental Monitoring', 3, 4);

INSERT INTO enrollments VALUES (1001, 101, 201, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1002, 101, 202, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1003, 102, 201, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1004, 103, 203, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1005, 103, 204, 'Spring 2026', 'Completed');
INSERT INTO enrollments VALUES (1006, 104, 201, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1007, 105, 205, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1008, 106, 205, 'Spring 2026', 'Completed');
INSERT INTO enrollments VALUES (1009, 107, 206, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1010, 108, 202, 'Fall 2026', 'Withdrawn');
"#;

/// Compact deterministic fixture for automated relationship tests (2 departments, 3 students,
/// 2 courses, 3 enrollments).
pub const UNIVERSITY_TEST_FIXTURE_SQL: &str = r#"
CREATE TABLE departments (department_id INTEGER PRIMARY KEY, department_name TEXT NOT NULL);
CREATE TABLE students (student_id INTEGER PRIMARY KEY, full_name TEXT NOT NULL, email TEXT NOT NULL, department_id INTEGER NOT NULL);
CREATE TABLE courses (course_id INTEGER PRIMARY KEY, course_title TEXT NOT NULL, credit_hours INTEGER NOT NULL, department_id INTEGER NOT NULL);
CREATE TABLE enrollments (enrollment_id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL, course_id INTEGER NOT NULL, semester TEXT NOT NULL, status TEXT NOT NULL);

INSERT INTO departments VALUES (1, 'Geoinformatics Engineering');
INSERT INTO departments VALUES (2, 'Computer Science');

INSERT INTO students VALUES (101, 'Demo Student A', 'student101@example.invalid', 1);
INSERT INTO students VALUES (102, 'Demo Student B', 'student102@example.invalid', 1);
INSERT INTO students VALUES (103, 'Demo Student C', 'student103@example.invalid', 2);

INSERT INTO courses VALUES (201, 'Database Management Systems', 3, 1);
INSERT INTO courses VALUES (202, 'Operating Systems', 4, 2);

INSERT INTO enrollments VALUES (1001, 101, 201, 'Fall 2026', 'Enrolled');
INSERT INTO enrollments VALUES (1002, 102, 201, 'Fall 2026', 'Completed');
INSERT INTO enrollments VALUES (1003, 103, 202, 'Fall 2026', 'Enrolled');
"#;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentRecord {
    pub department_id: i64,
    pub department_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudentRecord {
    pub student_id: i64,
    pub full_name: String,
    pub email: String,
    pub department_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CourseRecord {
    pub course_id: i64,
    pub course_title: String,
    pub credit_hours: i64,
    pub department_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnrollmentRecord {
    pub enrollment_id: i64,
    pub student_id: i64,
    pub course_id: i64,
    pub semester: String,
    pub status: String,
}

/// Application-side joined view assembled from genuine RustDB SELECT queries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkedEnrollmentView {
    pub enrollment_id: i64,
    pub student_id: i64,
    pub student_name: String,
    pub student_email: String,
    pub student_department: String,
    pub course_id: i64,
    pub course_title: String,
    pub credit_hours: Option<i64>,
    pub course_department: String,
    pub semester: String,
    pub status: String,
    pub has_missing_reference: bool,
}

/// Application-side University Records Management service running strictly on top of `Engine<S>`.
///
/// Enforcement boundary:
/// - Engine-level (always enforced even on raw SQL): PRIMARY KEY uniqueness/non-null, NOT NULL, strict types.
/// - Application-level (enforced by this service): parent foreign-key existence, parent delete/ID-update
///   restrictions, unique department_name, unique email, unique (student_id, course_id, semester),
///   positive IDs, credit_hours range (1..=6), lightweight email check, and status domain.
pub struct UniversityService;

impl UniversityService {
    /// Seeds a fresh empty database with the full synthetic university dataset through the real SQL engine.
    pub fn seed_university<S: StorageBackend>(engine: &mut Engine<S>) -> Result<usize, DbError> {
        if !engine.list_tables().is_empty() {
            return Err(DbError::new(
                ErrorKind::TableAlreadyExists,
                "Database is not empty; seed requires an empty database to avoid overwriting existing tables",
            ));
        }
        let results = engine
            .execute_script(UNIVERSITY_SEED_SQL)
            .map_err(|(_, err)| err)?;
        Ok(results.len())
    }

    /// Seeds a fresh empty database with the compact 2-dept/3-student/2-course/3-enrollment test fixture.
    pub fn seed_test_fixture<S: StorageBackend>(engine: &mut Engine<S>) -> Result<usize, DbError> {
        if !engine.list_tables().is_empty() {
            return Err(DbError::new(
                ErrorKind::TableAlreadyExists,
                "Database is not empty; test fixture seed requires an empty database",
            ));
        }
        let results = engine
            .execute_script(UNIVERSITY_TEST_FIXTURE_SQL)
            .map_err(|(_, err)| err)?;
        Ok(results.len())
    }

    pub fn list_departments<S: StorageBackend>(
        engine: &mut Engine<S>,
    ) -> Result<Vec<DepartmentRecord>, DbError> {
        let rows = select_rows(
            engine,
            "SELECT department_id, department_name FROM departments;",
        )?;
        rows.into_iter()
            .map(|r| {
                Ok(DepartmentRecord {
                    department_id: expect_int(&r[0], "departments.department_id")?,
                    department_name: expect_text(&r[1], "departments.department_name")?,
                })
            })
            .collect()
    }

    pub fn list_students<S: StorageBackend>(
        engine: &mut Engine<S>,
    ) -> Result<Vec<StudentRecord>, DbError> {
        let rows = select_rows(
            engine,
            "SELECT student_id, full_name, email, department_id FROM students;",
        )?;
        rows.into_iter()
            .map(|r| {
                Ok(StudentRecord {
                    student_id: expect_int(&r[0], "students.student_id")?,
                    full_name: expect_text(&r[1], "students.full_name")?,
                    email: expect_text(&r[2], "students.email")?,
                    department_id: expect_int(&r[3], "students.department_id")?,
                })
            })
            .collect()
    }

    pub fn list_courses<S: StorageBackend>(
        engine: &mut Engine<S>,
    ) -> Result<Vec<CourseRecord>, DbError> {
        let rows = select_rows(
            engine,
            "SELECT course_id, course_title, credit_hours, department_id FROM courses;",
        )?;
        rows.into_iter()
            .map(|r| {
                Ok(CourseRecord {
                    course_id: expect_int(&r[0], "courses.course_id")?,
                    course_title: expect_text(&r[1], "courses.course_title")?,
                    credit_hours: expect_int(&r[2], "courses.credit_hours")?,
                    department_id: expect_int(&r[3], "courses.department_id")?,
                })
            })
            .collect()
    }

    pub fn list_enrollments<S: StorageBackend>(
        engine: &mut Engine<S>,
    ) -> Result<Vec<EnrollmentRecord>, DbError> {
        let rows = select_rows(
            engine,
            "SELECT enrollment_id, student_id, course_id, semester, status FROM enrollments;",
        )?;
        rows.into_iter()
            .map(|r| {
                Ok(EnrollmentRecord {
                    enrollment_id: expect_int(&r[0], "enrollments.enrollment_id")?,
                    student_id: expect_int(&r[1], "enrollments.student_id")?,
                    course_id: expect_int(&r[2], "enrollments.course_id")?,
                    semester: expect_text(&r[3], "enrollments.semester")?,
                    status: expect_text(&r[4], "enrollments.status")?,
                })
            })
            .collect()
    }

    /// Builds a linked student/course/department enrollment view using genuine RustDB SELECT queries.
    /// Flags any missing parent references honestly if raw SQL bypassed application checks.
    pub fn list_linked_enrollments<S: StorageBackend>(
        engine: &mut Engine<S>,
    ) -> Result<Vec<LinkedEnrollmentView>, DbError> {
        let depts: HashMap<i64, String> = Self::list_departments(engine)?
            .into_iter()
            .map(|d| (d.department_id, d.department_name))
            .collect();
        let students: HashMap<i64, StudentRecord> = Self::list_students(engine)?
            .into_iter()
            .map(|s| (s.student_id, s))
            .collect();
        let courses: HashMap<i64, CourseRecord> = Self::list_courses(engine)?
            .into_iter()
            .map(|c| (c.course_id, c))
            .collect();
        let enrollments = Self::list_enrollments(engine)?;

        let mut view = Vec::with_capacity(enrollments.len());
        for enr in enrollments {
            let mut missing = false;

            let (student_name, student_email, student_department) =
                if let Some(st) = students.get(&enr.student_id) {
                    let dept = depts.get(&st.department_id).cloned().unwrap_or_else(|| {
                        missing = true;
                        format!("[Missing department #{}]", st.department_id)
                    });
                    (st.full_name.clone(), st.email.clone(), dept)
                } else {
                    missing = true;
                    (
                        format!("[Missing student #{}]", enr.student_id),
                        "[Unknown]".to_string(),
                        "[Unknown]".to_string(),
                    )
                };

            let (course_title, credit_hours, course_department) =
                if let Some(co) = courses.get(&enr.course_id) {
                    let dept = depts.get(&co.department_id).cloned().unwrap_or_else(|| {
                        missing = true;
                        format!("[Missing department #{}]", co.department_id)
                    });
                    (co.course_title.clone(), Some(co.credit_hours), dept)
                } else {
                    missing = true;
                    (
                        format!("[Missing course #{}]", enr.course_id),
                        None,
                        "[Unknown]".to_string(),
                    )
                };

            view.push(LinkedEnrollmentView {
                enrollment_id: enr.enrollment_id,
                student_id: enr.student_id,
                student_name,
                student_email,
                student_department,
                course_id: enr.course_id,
                course_title,
                credit_hours,
                course_department,
                semester: enr.semester,
                status: enr.status,
                has_missing_reference: missing,
            });
        }
        Ok(view)
    }

    pub fn create_department<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        rec: &DepartmentRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.department_id, "department_id")?;
        let name = validate_non_empty(&rec.department_name, "department_name")?;

        let existing = Self::list_departments(engine)?;
        if existing
            .iter()
            .any(|d| d.department_name.eq_ignore_ascii_case(name))
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Department name '{}' already exists",
                    name
                ),
            ));
        }

        let sql = format!(
            "INSERT INTO departments (department_id, department_name) VALUES ({}, {});",
            rec.department_id,
            sql_quote_text(name)
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn update_department<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        original_id: i64,
        rec: &DepartmentRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.department_id, "department_id")?;
        let name = validate_non_empty(&rec.department_name, "department_name")?;

        if original_id != rec.department_id {
            let has_students = Self::list_students(engine)?
                .iter()
                .any(|s| s.department_id == original_id);
            let has_courses = Self::list_courses(engine)?
                .iter()
                .any(|c| c.department_id == original_id);
            if has_students || has_courses {
                return Err(DbError::new(
                    ErrorKind::ConstraintViolation,
                    format!(
                        "[Application check] Cannot change department_id {original_id}: dependent students or courses exist"
                    ),
                ));
            }
        }

        let existing = Self::list_departments(engine)?;
        if existing
            .iter()
            .any(|d| d.department_id != original_id && d.department_name.eq_ignore_ascii_case(name))
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Department name '{}' is already used by another department",
                    name
                ),
            ));
        }

        let sql = format!(
            "UPDATE departments SET department_id = {}, department_name = {} WHERE department_id = {};",
            rec.department_id,
            sql_quote_text(name),
            original_id
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn delete_department<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        department_id: i64,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        let student_refs = Self::list_students(engine)?
            .into_iter()
            .filter(|s| s.department_id == department_id)
            .count();
        let course_refs = Self::list_courses(engine)?
            .into_iter()
            .filter(|c| c.department_id == department_id)
            .count();
        if student_refs > 0 || course_refs > 0 {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Cannot delete department {department_id}: referenced by {student_refs} student(s) and {course_refs} course(s)"
                ),
            ));
        }
        let sql = format!("DELETE FROM departments WHERE department_id = {department_id};");
        engine.execute_with_role(&sql, role)
    }

    pub fn create_student<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        rec: &StudentRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.student_id, "student_id")?;
        let full_name = validate_non_empty(&rec.full_name, "full_name")?;
        let email = validate_email(&rec.email)?;

        if !Self::list_departments(engine)?
            .iter()
            .any(|d| d.department_id == rec.department_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced department_id {} does not exist",
                    rec.department_id
                ),
            ));
        }

        if Self::list_students(engine)?
            .iter()
            .any(|s| s.email.eq_ignore_ascii_case(email))
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!("[Application check] Student email '{email}' already exists"),
            ));
        }

        let sql = format!(
            "INSERT INTO students (student_id, full_name, email, department_id) VALUES ({}, {}, {}, {});",
            rec.student_id,
            sql_quote_text(full_name),
            sql_quote_text(email),
            rec.department_id
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn update_student<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        original_id: i64,
        rec: &StudentRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.student_id, "student_id")?;
        let full_name = validate_non_empty(&rec.full_name, "full_name")?;
        let email = validate_email(&rec.email)?;

        if original_id != rec.student_id
            && Self::list_enrollments(engine)?
                .iter()
                .any(|e| e.student_id == original_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Cannot change student_id {original_id}: dependent enrollments exist"
                ),
            ));
        }

        if !Self::list_departments(engine)?
            .iter()
            .any(|d| d.department_id == rec.department_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced department_id {} does not exist",
                    rec.department_id
                ),
            ));
        }

        if Self::list_students(engine)?
            .iter()
            .any(|s| s.student_id != original_id && s.email.eq_ignore_ascii_case(email))
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Student email '{email}' is already used by another student"
                ),
            ));
        }

        let sql = format!(
            "UPDATE students SET student_id = {}, full_name = {}, email = {}, department_id = {} WHERE student_id = {};",
            rec.student_id,
            sql_quote_text(full_name),
            sql_quote_text(email),
            rec.department_id,
            original_id
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn delete_student<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        student_id: i64,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        let refs = Self::list_enrollments(engine)?
            .into_iter()
            .filter(|e| e.student_id == student_id)
            .count();
        if refs > 0 {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Cannot delete student {student_id}: referenced by {refs} enrollment(s)"
                ),
            ));
        }
        let sql = format!("DELETE FROM students WHERE student_id = {student_id};");
        engine.execute_with_role(&sql, role)
    }

    pub fn create_course<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        rec: &CourseRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.course_id, "course_id")?;
        let title = validate_non_empty(&rec.course_title, "course_title")?;
        validate_credit_hours(rec.credit_hours)?;

        if !Self::list_departments(engine)?
            .iter()
            .any(|d| d.department_id == rec.department_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced department_id {} does not exist",
                    rec.department_id
                ),
            ));
        }

        let sql = format!(
            "INSERT INTO courses (course_id, course_title, credit_hours, department_id) VALUES ({}, {}, {}, {});",
            rec.course_id,
            sql_quote_text(title),
            rec.credit_hours,
            rec.department_id
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn update_course<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        original_id: i64,
        rec: &CourseRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.course_id, "course_id")?;
        let title = validate_non_empty(&rec.course_title, "course_title")?;
        validate_credit_hours(rec.credit_hours)?;

        if original_id != rec.course_id
            && Self::list_enrollments(engine)?
                .iter()
                .any(|e| e.course_id == original_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Cannot change course_id {original_id}: dependent enrollments exist"
                ),
            ));
        }

        if !Self::list_departments(engine)?
            .iter()
            .any(|d| d.department_id == rec.department_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced department_id {} does not exist",
                    rec.department_id
                ),
            ));
        }

        let sql = format!(
            "UPDATE courses SET course_id = {}, course_title = {}, credit_hours = {}, department_id = {} WHERE course_id = {};",
            rec.course_id,
            sql_quote_text(title),
            rec.credit_hours,
            rec.department_id,
            original_id
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn delete_course<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        course_id: i64,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        let refs = Self::list_enrollments(engine)?
            .into_iter()
            .filter(|e| e.course_id == course_id)
            .count();
        if refs > 0 {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Cannot delete course {course_id}: referenced by {refs} enrollment(s)"
                ),
            ));
        }
        let sql = format!("DELETE FROM courses WHERE course_id = {course_id};");
        engine.execute_with_role(&sql, role)
    }

    pub fn create_enrollment<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        rec: &EnrollmentRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.enrollment_id, "enrollment_id")?;
        let semester = validate_non_empty(&rec.semester, "semester")?;
        let status = validate_status(&rec.status)?;

        if !Self::list_students(engine)?
            .iter()
            .any(|s| s.student_id == rec.student_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced student_id {} does not exist",
                    rec.student_id
                ),
            ));
        }
        if !Self::list_courses(engine)?
            .iter()
            .any(|c| c.course_id == rec.course_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced course_id {} does not exist",
                    rec.course_id
                ),
            ));
        }

        if Self::list_enrollments(engine)?.iter().any(|e| {
            e.student_id == rec.student_id
                && e.course_id == rec.course_id
                && e.semester.eq_ignore_ascii_case(semester)
        }) {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Student {} is already enrolled in course {} for '{}'",
                    rec.student_id, rec.course_id, semester
                ),
            ));
        }

        let sql = format!(
            "INSERT INTO enrollments (enrollment_id, student_id, course_id, semester, status) VALUES ({}, {}, {}, {}, {});",
            rec.enrollment_id,
            rec.student_id,
            rec.course_id,
            sql_quote_text(semester),
            sql_quote_text(status)
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn update_enrollment<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        original_id: i64,
        rec: &EnrollmentRecord,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        validate_positive_id(rec.enrollment_id, "enrollment_id")?;
        let semester = validate_non_empty(&rec.semester, "semester")?;
        let status = validate_status(&rec.status)?;

        if !Self::list_students(engine)?
            .iter()
            .any(|s| s.student_id == rec.student_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced student_id {} does not exist",
                    rec.student_id
                ),
            ));
        }
        if !Self::list_courses(engine)?
            .iter()
            .any(|c| c.course_id == rec.course_id)
        {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Referenced course_id {} does not exist",
                    rec.course_id
                ),
            ));
        }

        if Self::list_enrollments(engine)?.iter().any(|e| {
            e.enrollment_id != original_id
                && e.student_id == rec.student_id
                && e.course_id == rec.course_id
                && e.semester.eq_ignore_ascii_case(semester)
        }) {
            return Err(DbError::new(
                ErrorKind::ConstraintViolation,
                format!(
                    "[Application check] Duplicate enrollment for student {}, course {}, semester '{}'",
                    rec.student_id, rec.course_id, semester
                ),
            ));
        }

        let sql = format!(
            "UPDATE enrollments SET enrollment_id = {}, student_id = {}, course_id = {}, semester = {}, status = {} WHERE enrollment_id = {};",
            rec.enrollment_id,
            rec.student_id,
            rec.course_id,
            sql_quote_text(semester),
            sql_quote_text(status),
            original_id
        );
        engine.execute_with_role(&sql, role)
    }

    pub fn delete_enrollment<S: StorageBackend>(
        engine: &mut Engine<S>,
        role: DemoRole,
        enrollment_id: i64,
    ) -> Result<QueryResult, DbError> {
        ensure_write_role(role)?;
        let sql = format!("DELETE FROM enrollments WHERE enrollment_id = {enrollment_id};");
        engine.execute_with_role(&sql, role)
    }
}

fn ensure_write_role(role: DemoRole) -> Result<(), DbError> {
    if role == DemoRole::Viewer {
        return Err(DbError::new(
            ErrorKind::PermissionDenied,
            "Demo role 'viewer' is read-only and cannot modify university records",
        ));
    }
    Ok(())
}

fn select_rows<S: StorageBackend>(
    engine: &mut Engine<S>,
    sql: &str,
) -> Result<Vec<Vec<Value>>, DbError> {
    match engine.execute(sql)? {
        QueryResult::Select { rows, .. } => Ok(rows),
        QueryResult::Command { .. } => Err(DbError::new(
            ErrorKind::InvalidSchema,
            "Expected SELECT result set",
        )),
    }
}

fn expect_int(val: &Value, field: &str) -> Result<i64, DbError> {
    match val {
        Value::Integer(n) => Ok(*n),
        _ => Err(DbError::new(
            ErrorKind::TypeMismatch,
            format!("Expected INTEGER for '{field}'"),
        )),
    }
}

fn expect_text(val: &Value, field: &str) -> Result<String, DbError> {
    match val {
        Value::Text(s) => Ok(s.clone()),
        _ => Err(DbError::new(
            ErrorKind::TypeMismatch,
            format!("Expected TEXT for '{field}'"),
        )),
    }
}

fn validate_positive_id(id: i64, field: &str) -> Result<(), DbError> {
    if id <= 0 {
        return Err(DbError::new(
            ErrorKind::ConstraintViolation,
            format!("[Application check] {field} must be a positive integer (> 0)"),
        ));
    }
    Ok(())
}

fn validate_non_empty<'a>(raw: &'a str, field: &str) -> Result<&'a str, DbError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(DbError::new(
            ErrorKind::ConstraintViolation,
            format!("[Application check] {field} cannot be blank"),
        ));
    }
    Ok(trimmed)
}

fn validate_credit_hours(credits: i64) -> Result<(), DbError> {
    if !(1..=6).contains(&credits) {
        return Err(DbError::new(
            ErrorKind::ConstraintViolation,
            "[Application check] credit_hours must be between 1 and 6",
        ));
    }
    Ok(())
}

fn validate_email(raw: &str) -> Result<&str, DbError> {
    let trimmed = validate_non_empty(raw, "email")?;
    let parts: Vec<&str> = trimmed.split('@').collect();
    if parts.len() != 2
        || parts[0].is_empty()
        || parts[1].is_empty()
        || !parts[1].contains('.')
        || trimmed.contains(char::is_whitespace)
    {
        return Err(DbError::new(
            ErrorKind::ConstraintViolation,
            format!("[Application check] '{trimmed}' is not a valid email address"),
        ));
    }
    Ok(trimmed)
}

fn validate_status(raw: &str) -> Result<&str, DbError> {
    let trimmed = validate_non_empty(raw, "status")?;
    if !ALLOWED_ENROLLMENT_STATUSES.contains(&trimmed) {
        return Err(DbError::new(
            ErrorKind::ConstraintViolation,
            format!(
                "[Application check] status must be one of: {}",
                ALLOWED_ENROLLMENT_STATUSES.join(", ")
            ),
        ));
    }
    Ok(trimmed)
}
