-- =============================================================================
-- Module 02 Upgrade — Google Shared Drive Folder & File Sync
-- Structure: Finance Memos / [Year] / [Entity] / [Ref — Title] / 01_Quotes...
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

ALTER TABLE procurement_requests
  ADD COLUMN IF NOT EXISTS drive_folder_id VARCHAR(128) NULL AFTER stage_due_at,
  ADD COLUMN IF NOT EXISTS drive_folder_url VARCHAR(500) NULL AFTER drive_folder_id;

ALTER TABLE vendor_quotes
  ADD COLUMN IF NOT EXISTS drive_file_id VARCHAR(128) NULL AFTER file_data,
  ADD COLUMN IF NOT EXISTS drive_file_url VARCHAR(500) NULL AFTER drive_file_id;

ALTER TABLE finance_memos
  ADD COLUMN IF NOT EXISTS contract_drive_file_id VARCHAR(128) NULL AFTER contract_uploaded_at,
  ADD COLUMN IF NOT EXISTS memo_pdf_drive_file_id VARCHAR(128) NULL AFTER contract_drive_file_id,
  ADD COLUMN IF NOT EXISTS receipt_drive_file_id VARCHAR(128) NULL AFTER memo_pdf_drive_file_id;
