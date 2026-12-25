-- SUNU MOYENNE — Assiduité et validation des notes (migration additive)
CREATE TABLE IF NOT EXISTS student_attendance (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  enrollment_id BIGINT UNSIGNED NOT NULL,
  class_id BIGINT UNSIGNED NOT NULL,
  school_year_id BIGINT UNSIGNED NOT NULL,
  attendance_date DATE NOT NULL,
  status ENUM('PRESENT','ABSENT','LATE','EXCUSED') NOT NULL DEFAULT 'PRESENT',
  reason VARCHAR(500) NULL,
  recorded_by_admin BIGINT UNSIGNED NULL,
  recorded_by_teacher BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_attendance_enrollment_date (enrollment_id, attendance_date),
  KEY idx_attendance_class_date (class_id, attendance_date, status),
  KEY idx_attendance_year_date (school_year_id, attendance_date),
  CONSTRAINT fk_attendance_enrollment FOREIGN KEY (enrollment_id) REFERENCES enrollments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_year FOREIGN KEY (school_year_id) REFERENCES school_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_admin FOREIGN KEY (recorded_by_admin) REFERENCES admin_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_attendance_teacher FOREIGN KEY (recorded_by_teacher) REFERENCES teachers(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grade_submissions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  class_subject_id BIGINT UNSIGNED NOT NULL,
  term_id BIGINT UNSIGNED NOT NULL,
  teacher_id BIGINT UNSIGNED NOT NULL,
  status ENUM('SUBMITTED','APPROVED','REJECTED') NOT NULL DEFAULT 'SUBMITTED',
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by_admin BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  review_note VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_grade_submission_assignment_term (class_subject_id, term_id),
  KEY idx_grade_submission_status (status, submitted_at),
  KEY idx_grade_submission_teacher (teacher_id, submitted_at),
  CONSTRAINT fk_grade_submission_assignment FOREIGN KEY (class_subject_id, term_id) REFERENCES class_subjects(id, term_id) ON DELETE RESTRICT,
  CONSTRAINT fk_grade_submission_teacher FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE RESTRICT,
  CONSTRAINT fk_grade_submission_admin FOREIGN KEY (reviewed_by_admin) REFERENCES admin_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
