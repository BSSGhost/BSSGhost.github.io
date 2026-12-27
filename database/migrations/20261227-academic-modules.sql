-- SUNU MOYENNE : examens, compositions et annonces.
-- Les tables sont aussi créées automatiquement par le service à la première requête.
CREATE TABLE IF NOT EXISTS school_exams (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  description TEXT NULL,
  class_id BIGINT UNSIGNED NULL,
  subject_id BIGINT UNSIGNED NULL,
  term_id BIGINT UNSIGNED NULL,
  exam_date DATE NOT NULL,
  start_time TIME NULL,
  end_time TIME NULL,
  room VARCHAR(120) NULL,
  proctor_teacher_id BIGINT UNSIGNED NULL,
  status ENUM('PLANNED','PUBLISHED','CANCELLED') NOT NULL DEFAULT 'PLANNED',
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_school_exams_date (exam_date,status),
  KEY idx_school_exams_class (class_id,exam_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS school_announcements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  body TEXT NOT NULL,
  audience ENUM('ALL','STUDENTS','TEACHERS','ADMINS') NOT NULL DEFAULT 'ALL',
  priority ENUM('NORMAL','IMPORTANT','URGENT') NOT NULL DEFAULT 'NORMAL',
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  published_at DATETIME NULL,
  expires_at DATETIME NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_school_announcements_public (is_published,published_at,expires_at),
  KEY idx_school_announcements_audience (audience)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- Ajout compatible si la table existait déjà avant l'ajout des surveillants.
SET @academic_db = DATABASE();
SET @proctor_sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE school_exams ADD COLUMN proctor_teacher_id BIGINT UNSIGNED NULL AFTER room',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @academic_db
    AND TABLE_NAME = 'school_exams'
    AND COLUMN_NAME = 'proctor_teacher_id'
);
PREPARE academic_proctor_stmt FROM @proctor_sql;
EXECUTE academic_proctor_stmt;
DEALLOCATE PREPARE academic_proctor_stmt;
