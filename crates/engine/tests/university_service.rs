use rustdb_engine::{
    DemoRole, DepartmentRecord, Engine, EnrollmentRecord, ErrorKind, MemoryStore, StudentRecord,
    UniversityService,
};

fn seeded_university() -> Engine<MemoryStore> {
    let mut eng = Engine::open(MemoryStore::new_empty()).unwrap();
    UniversityService::seed_test_fixture(&mut eng).unwrap();
    eng
}

#[test]
fn system_036_to_041_university_relationships_and_integrity() {
    let mut eng = seeded_university();

    // SYSTEM-036: valid enrollment links correct parent names in linked view
    UniversityService::create_enrollment(
        &mut eng,
        DemoRole::Editor,
        &EnrollmentRecord {
            enrollment_id: 1004,
            student_id: 101,
            course_id: 202,
            semester: "Fall 2026".to_string(),
            status: "Enrolled".to_string(),
        },
    )
    .unwrap();

    let linked = UniversityService::list_linked_enrollments(&mut eng).unwrap();
    let added = linked
        .iter()
        .find(|e| e.enrollment_id == 1004)
        .expect("new enrollment visible");
    assert_eq!(added.student_name, "Demo Student A");
    assert_eq!(added.course_title, "Operating Systems");
    assert!(!added.has_missing_reference);

    // SYSTEM-037: missing student rejected at application layer
    let err = UniversityService::create_enrollment(
        &mut eng,
        DemoRole::Editor,
        &EnrollmentRecord {
            enrollment_id: 1005,
            student_id: 999,
            course_id: 201,
            semester: "Fall 2026".to_string(),
            status: "Enrolled".to_string(),
        },
    )
    .unwrap_err();
    assert_eq!(err.kind, ErrorKind::ConstraintViolation);

    // SYSTEM-038: missing course rejected at application layer
    let err = UniversityService::create_enrollment(
        &mut eng,
        DemoRole::Editor,
        &EnrollmentRecord {
            enrollment_id: 1006,
            student_id: 101,
            course_id: 999,
            semester: "Fall 2026".to_string(),
            status: "Enrolled".to_string(),
        },
    )
    .unwrap_err();
    assert_eq!(err.kind, ErrorKind::ConstraintViolation);

    // SYSTEM-039: duplicate (student_id, course_id, semester) rejected even with new enrollment_id
    let err = UniversityService::create_enrollment(
        &mut eng,
        DemoRole::Editor,
        &EnrollmentRecord {
            enrollment_id: 1007,
            student_id: 101,
            course_id: 201,
            semester: "Fall 2026".to_string(),
            status: "Enrolled".to_string(),
        },
    )
    .unwrap_err();
    assert_eq!(err.kind, ErrorKind::ConstraintViolation);

    // SYSTEM-040: deleting parent department referenced by students/courses blocked
    let err = UniversityService::delete_department(&mut eng, DemoRole::Editor, 1).unwrap_err();
    assert_eq!(err.kind, ErrorKind::ConstraintViolation);

    // SYSTEM-041: updating student_id when enrollments reference it blocked
    let err = UniversityService::update_student(
        &mut eng,
        DemoRole::Editor,
        101,
        &StudentRecord {
            student_id: 901,
            full_name: "Demo Student A".to_string(),
            email: "student101@example.invalid".to_string(),
            department_id: 1,
        },
    )
    .unwrap_err();
    assert_eq!(err.kind, ErrorKind::ConstraintViolation);

    // Deleting an unreferenced department succeeds
    UniversityService::create_department(
        &mut eng,
        DemoRole::Editor,
        &DepartmentRecord {
            department_id: 9,
            department_name: "Temporary Dept".to_string(),
        },
    )
    .unwrap();
    UniversityService::delete_department(&mut eng, DemoRole::Editor, 9).unwrap();
}

#[test]
fn system_042_043_role_simulation_and_raw_sql_boundary() {
    let mut eng = seeded_university();

    // SYSTEM-042: Viewer can SELECT
    eng.execute_with_role("SELECT * FROM students;", DemoRole::Viewer)
        .unwrap();

    // SYSTEM-043: Viewer write rejected based on parsed AST even with mixed casing and leading spaces
    let err = eng
        .execute_with_role(
            "   iNsErT INTO departments VALUES (99, 'Bypass Attempt');",
            DemoRole::Viewer,
        )
        .unwrap_err();
    assert_eq!(err.kind, ErrorKind::PermissionDenied);

    // Editor cannot execute DDL CREATE TABLE, but Admin can
    let err = eng
        .execute_with_role(
            "CREATE TABLE temp_x (id INTEGER PRIMARY KEY);",
            DemoRole::Editor,
        )
        .unwrap_err();
    assert_eq!(err.kind, ErrorKind::PermissionDenied);
    eng.execute_with_role(
        "CREATE TABLE temp_x (id INTEGER PRIMARY KEY);",
        DemoRole::Admin,
    )
    .unwrap();

    // Honest boundary test: raw SQL can bypass application-side FK checks, and linked view flags it cleanly
    eng.execute("INSERT INTO enrollments VALUES (9999, 777, 888, 'Fall 2026', 'Enrolled');")
        .unwrap();
    let linked = UniversityService::list_linked_enrollments(&mut eng).unwrap();
    let orphan = linked
        .iter()
        .find(|e| e.enrollment_id == 9999)
        .expect("orphan enrollment present");
    assert!(orphan.has_missing_reference);
    assert!(orphan.student_name.contains("Missing student #777"));
    assert!(orphan.course_title.contains("Missing course #888"));
}
