-- =============================================================================
-- Module 02 Upgrade — Email Notifications, Business-Hours SLA & Morning Digest
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

ALTER TABLE procurement_requests
  ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'STANDARD' AFTER status,
  ADD COLUMN IF NOT EXISTS due_date DATE NULL AFTER priority,
  ADD COLUMN IF NOT EXISTS stage_entered_at DATETIME NULL AFTER due_date,
  ADD COLUMN IF NOT EXISTS stage_due_at DATETIME NULL AFTER stage_entered_at;

CREATE TABLE IF NOT EXISTS email_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  module VARCHAR(40) NOT NULL,
  record_id INT NOT NULL DEFAULT 0,
  stage_key VARCHAR(64) NOT NULL DEFAULT '',
  reminder_type VARCHAR(40) NOT NULL,
  recipient_email VARCHAR(190) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'SENT',
  error_message TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_email_dedupe (module, record_id, stage_key, reminder_type, recipient_email),
  INDEX idx_email_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
