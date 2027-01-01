-- =============================================================================
-- Module 02 Upgrade — Contract / Service Agreement Attachment & Approval Gate
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

ALTER TABLE procurement_requests
  ADD COLUMN IF NOT EXISTS requires_contract TINYINT(1) NOT NULL DEFAULT 0 AFTER sole_source_reason;

ALTER TABLE finance_memos
  ADD COLUMN IF NOT EXISTS contract_file_name VARCHAR(255) NULL AFTER receipt_data,
  ADD COLUMN IF NOT EXISTS contract_mime_type VARCHAR(120) NULL AFTER contract_file_name,
  ADD COLUMN IF NOT EXISTS contract_data LONGBLOB NULL AFTER contract_mime_type,
  ADD COLUMN IF NOT EXISTS contract_uploaded_at DATETIME NULL AFTER contract_data;
