-- SUNU MOYENNE — Migration additive pour la gestion des compositions
-- À exécuter une seule fois dans la base Aiven utilisée par Render.
-- Cette migration n'efface aucune donnée et conserve le comportement historique
-- en utilisant DEFAULT TRUE pour les enregistrements existants.

SET @db_name = DATABASE();

-- Ajouter subjects.has_composition si la colonne est absente.
SET @sql_subjects = (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE `subjects` ADD COLUMN `has_composition` BOOLEAN NOT NULL DEFAULT TRUE',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db_name
    AND TABLE_NAME = 'subjects'
    AND COLUMN_NAME = 'has_composition'
);
PREPARE stmt_subjects FROM @sql_subjects;
EXECUTE stmt_subjects;
DEALLOCATE PREPARE stmt_subjects;

-- Ajouter class_subjects.has_composition si la colonne est absente.
SET @sql_class_subjects = (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE `class_subjects` ADD COLUMN `has_composition` BOOLEAN NOT NULL DEFAULT TRUE',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db_name
    AND TABLE_NAME = 'class_subjects'
    AND COLUMN_NAME = 'has_composition'
);
PREPARE stmt_class_subjects FROM @sql_class_subjects;
EXECUTE stmt_class_subjects;
DEALLOCATE PREPARE stmt_class_subjects;

-- Vérification : les deux lignes doivent apparaître avec DATA_TYPE = tinyint.
SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = @db_name
  AND TABLE_NAME IN ('subjects', 'class_subjects')
  AND COLUMN_NAME = 'has_composition'
ORDER BY TABLE_NAME;
