ALTER TABLE test_assignments
    ADD COLUMN scheduled_date DATE NULL DEFAULT NULL AFTER target_label;

UPDATE test_assignments
SET scheduled_date = DATE(created_at)
WHERE scheduled_date IS NULL;