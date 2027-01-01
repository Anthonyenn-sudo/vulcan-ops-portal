-- =============================================================================
-- Module 01 Patch — Invite-Only Onboarding & Single-Account Enforcement
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' AFTER active,
  ADD COLUMN IF NOT EXISTS invite_token VARCHAR(128) NULL UNIQUE AFTER status,
  ADD COLUMN IF NOT EXISTS invite_expires_at DATETIME NULL AFTER invite_token,
  ADD COLUMN IF NOT EXISTS invited_by INT NULL AFTER invite_expires_at,
  ADD COLUMN IF NOT EXISTS accepted_at DATETIME NULL AFTER invited_by;
