SET @db_name = DATABASE();

-- Додаємо колонку class_folder (папка класу)
SET @has_class_col = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = @db_name
      AND TABLE_NAME = 'tests'
      AND COLUMN_NAME = 'class_folder'
);

SET @sql_add_class = IF(
    @has_class_col = 0,
    'ALTER TABLE tests ADD COLUMN class_folder VARCHAR(100) NULL DEFAULT NULL AFTER description',
    'SELECT 1'
);
PREPARE stmt_class FROM @sql_add_class;
EXECUTE stmt_class;
DEALLOCATE PREPARE stmt_class;

-- Додаємо колонку topic_folder (папка теми в класі)
SET @has_topic_col = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = @db_name
      AND TABLE_NAME = 'tests'
      AND COLUMN_NAME = 'topic_folder'
);

SET @sql_add_topic = IF(
    @has_topic_col = 0,
    'ALTER TABLE tests ADD COLUMN topic_folder VARCHAR(150) NULL DEFAULT NULL AFTER class_folder',
    'SELECT 1'
);
PREPARE stmt_topic FROM @sql_add_topic;
EXECUTE stmt_topic;
DEALLOCATE PREPARE stmt_topic;

-- Додаємо індекс для фільтрації та групування по класу і темі
SET @has_idx = (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = @db_name
      AND TABLE_NAME = 'tests'
      AND INDEX_NAME = 'idx_tests_class_topic'
);

SET @sql_add_idx = IF(
    @has_idx = 0,
    'ALTER TABLE tests ADD INDEX idx_tests_class_topic (class_folder, topic_folder)',
    'SELECT 1'
);
PREPARE stmt_idx FROM @sql_add_idx;
EXECUTE stmt_idx;
DEALLOCATE PREPARE stmt_idx;