CREATE TABLE IF NOT EXISTS question_attachments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    question_id INT NOT NULL,
    media_type ENUM('image') NOT NULL DEFAULT 'image',
    storage_path VARCHAR(500) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size INT UNSIGNED NOT NULL,
    width INT UNSIGNED NULL,
    height INT UNSIGNED NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_attachments_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
    INDEX idx_attachments_question (question_id)
);