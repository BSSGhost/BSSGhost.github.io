-- Migration additive : ajoute has_composition aux matières
-- MySQL 8 / MariaDB compatible. Aucune suppression de données.

-- Vérifier si la colonne existe déjà
SET @has_composition_exists = (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'subjects'
    AND COLUMN_NAME = 'has_composition'
);

-- Ajouter la colonne has_composition si elle n'existe pas
SET @add_has_composition = IF(
  @has_composition_exists = 0,
  'ALTER TABLE subjects ADD COLUMN has_composition BOOLEAN NOT NULL DEFAULT TRUE AFTER coefficient',
  'SELECT 1'
);

PREPARE statement FROM @add_has_composition;
EXECUTE statement;
DEALLOCATE PREPARE statement;

-- Mise à jour : par défaut, toutes les matières existantes admettent une composition
-- (compatibilité avec le comportement existant DEFAULT TRUE)
UPDATE subjects SET has_composition = TRUE WHERE has_composition IS NULL;

-- Note : la colonne subjects.coefficient est maintenant NULLisable.
-- Elle sert de coefficient de référence mais la valeur réelle est définie
-- dans class_subjects au moment de l'affectation professeur/classe.
-- Si subjects.coefficient est NULL, on utilise 1.00 par défaut.
