-- Міграція: додавання шкал оцінювання, режиму "лише 100% відповіді" та підсумкової оцінки у спробах

CREATE TABLE IF NOT EXISTS grading_scales (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    strict_100_percent TINYINT(1) NOT NULL DEFAULT 0,
    tiers_json LONGTEXT NOT NULL,
    created_by INT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Наповнення дефолтною 12-бальною шкалою (якщо такої ще немає)
INSERT INTO grading_scales (name, is_default, strict_100_percent, tiers_json)
SELECT
    'Стандартна 12-бальна шкала',
    1,
    0,
    '[{"grade":12,"minPercent":92},{"grade":11,"minPercent":83},{"grade":10,"minPercent":75},{"grade":9,"minPercent":67},{"grade":8,"minPercent":58},{"grade":7,"minPercent":50},{"grade":6,"minPercent":42},{"grade":5,"minPercent":33},{"grade":4,"minPercent":25},{"grade":3,"minPercent":17},{"grade":2,"minPercent":8},{"grade":1,"minPercent":4}]'
WHERE NOT EXISTS (
    SELECT 1 FROM grading_scales WHERE is_default = 1 OR name = 'Стандартна 12-бальна шкала'
);

-- Додаємо поля налаштувань оцінювання до таблиці test_assignments
ALTER TABLE test_assignments
    ADD COLUMN grading_scale_id INT NULL,
    ADD COLUMN strict_100_percent TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN grading_scale LONGTEXT NULL;

-- Прив'язуємо існуючі запуски до дефолтної шкали, якщо шкала ще не задана
UPDATE test_assignments
SET grading_scale_id = (
    SELECT id FROM grading_scales WHERE is_default = 1 ORDER BY id ASC LIMIT 1
)
WHERE grading_scale_id IS NULL;

-- Додаємо підраховані сервером поля результату у таблицю attempts
ALTER TABLE attempts
    ADD COLUMN max_score DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER score,
    ADD COLUMN percent DECIMAL(5,1) NOT NULL DEFAULT 0.0 AFTER max_score,
    ADD COLUMN grade DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER percent,
    ADD COLUMN max_grade DECIMAL(5,2) NOT NULL DEFAULT 12.00 AFTER grade;