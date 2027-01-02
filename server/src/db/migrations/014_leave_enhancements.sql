-- =============================================================================
-- Module 03 Upgrade — Half-Day Leave, Official Approval PDF, Admin Recall,
-- Google Calendar Sync & Ghana Islamic Statutory Holidays (estimated/editable)
-- =============================================================================

ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS day_part VARCHAR(16) NOT NULL DEFAULT 'FULL' AFTER working_days,
  ADD COLUMN IF NOT EXISTS approval_pdf_data LONGBLOB NULL AFTER drive_file_url,
  ADD COLUMN IF NOT EXISTS approval_pdf_drive_id VARCHAR(128) NULL AFTER approval_pdf_data,
  ADD COLUMN IF NOT EXISTS approval_pdf_drive_url VARCHAR(500) NULL AFTER approval_pdf_drive_id,
  ADD COLUMN IF NOT EXISTS recalled_by INT NULL AFTER exec_comment,
  ADD COLUMN IF NOT EXISTS recalled_at DATETIME NULL AFTER recalled_by,
  ADD COLUMN IF NOT EXISTS recall_reason TEXT NULL AFTER recalled_at,
  ADD COLUMN IF NOT EXISTS gcal_event_id VARCHAR(160) NULL AFTER approval_pdf_drive_url,
  ADD COLUMN IF NOT EXISTS gcal_event_url VARCHAR(500) NULL AFTER gcal_event_id;

-- Seed estimated Ghana Islamic public holidays (editable by Admin once officially gazetted)
INSERT IGNORE INTO public_holidays (holiday_date, name, year) VALUES
  ('2026-03-20', 'Eid al-Fitr (Est. — editable)', 2026),
  ('2026-05-27', 'Eid al-Adha (Est. — editable)', 2026),
  ('2027-03-10', 'Eid al-Fitr (Est. — editable)', 2027),
  ('2027-05-17', 'Eid al-Adha (Est. — editable)', 2027);
