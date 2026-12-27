-- SUNU MOYENNE — Retrait du module d’assiduité et validation pédagogique.
-- La table student_attendance est supprimée car le module Absences & retards est retiré.
DROP TABLE IF EXISTS student_attendance;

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
