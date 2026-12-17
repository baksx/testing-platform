ALTER TABLE users
    ADD COLUMN role ENUM('admin', 'teacher') NOT NULL DEFAULT 'teacher' AFTER full_name;
