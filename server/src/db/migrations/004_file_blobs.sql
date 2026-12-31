-- =============================================================================
-- Module 02 Patch — Persist uploaded quote scans & receipts in MariaDB/MySQL
-- Prevents file loss across Hostinger GitHub redeployments.
-- =============================================================================

ALTER TABLE vendor_quotes
  ADD COLUMN IF NOT EXISTS file_data LONGBLOB NULL AFTER storage_path;

ALTER TABLE finance_memos
  ADD COLUMN IF NOT EXISTS receipt_mime_type VARCHAR(120) NULL AFTER receipt_file_name,
  ADD COLUMN IF NOT EXISTS receipt_data LONGBLOB NULL AFTER receipt_storage_path;
