CREATE TABLE IF NOT EXISTS test_assignments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    test_id INT NOT NULL,
    created_by INT NULL,
    target_label VARCHAR(100) NULL,
    access_code VARCHAR(32) UNIQUE NOT NULL,
    time_limit_minutes INT NULL DEFAULT NULL,
    max_attempts INT NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_assignments_test FOREIGN KEY (test_id) REFERENCES tests(id) ON DELETE CASCADE,
    CONSTRAINT fk_assignments_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Переносимо існуючі запуски з tests у test_assignments
INSERT INTO test_assignments (test_id, created_by, target_label, access_code, time_limit_minutes, max_attempts, is_active, created_at)
SELECT id, created_by, NULL, access_code,
       CASE WHEN time_limit_minutes > 0 THEN time_limit_minutes ELSE NULL END,
       max_attempts, is_active, created_at
FROM tests
WHERE access_code IS NOT NULL AND access_code <> '';

ALTER TABLE attempts
    ADD COLUMN assignment_id INT NULL AFTER test_id,
    ADD CONSTRAINT fk_attempts_assignment FOREIGN KEY (assignment_id) REFERENCES test_assignments(id) ON DELETE SET NULL;

UPDATE attempts a
JOIN tests t ON t.id = a.test_id
JOIN test_assignments ta ON ta.access_code = t.access_code
SET a.assignment_id = ta.id
WHERE a.assignment_id IS NULL;