-- =============================================================================
-- Module 03 — Leave Management
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

CREATE TABLE IF NOT EXISTS leave_entitlements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  year INT NOT NULL,
  annual_days DECIMAL(5,1) NOT NULL DEFAULT 21.0,
  carry_over_days DECIMAL(5,1) NOT NULL DEFAULT 0.0,
  notes VARCHAR(255) NULL,
  updated_by INT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_leave_ent_user_year (user_id, year),
  CONSTRAINT fk_leave_ent_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_leave_ent_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS public_holidays (
  id INT AUTO_INCREMENT PRIMARY KEY,
  holiday_date DATE NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  year INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pub_hol_year (year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leave_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ref_code VARCHAR(32) NULL UNIQUE,
  user_id INT NOT NULL,
  entity_id INT NOT NULL,
  leave_type VARCHAR(32) NOT NULL, -- ANNUAL | SICK | CASUAL | BEREAVEMENT | MATERNITY_PATERNITY | STUDY | UNPAID
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  working_days DECIMAL(5,1) NOT NULL,
  reason TEXT NOT NULL,
  handover_user_id INT NULL,
  handover_notes TEXT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_ADMIN', -- PENDING_ADMIN | PENDING_EXEC | APPROVED | REJECTED | CANCELLED
  admin_approver_id INT NULL,
  admin_decided_at DATETIME NULL,
  admin_comment TEXT NULL,
  exec_approver_id INT NULL,
  exec_decided_at DATETIME NULL,
  exec_comment TEXT NULL,
  attachment_name VARCHAR(255) NULL,
  attachment_mime VARCHAR(120) NULL,
  attachment_data LONGBLOB NULL,
  drive_folder_id VARCHAR(128) NULL,
  drive_folder_url VARCHAR(500) NULL,
  drive_file_id VARCHAR(128) NULL,
  drive_file_url VARCHAR(500) NULL,
  stage_entered_at DATETIME NULL,
  stage_due_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_leave_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_leave_entity FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE RESTRICT,
  CONSTRAINT fk_leave_handover FOREIGN KEY (handover_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_leave_admin FOREIGN KEY (admin_approver_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_leave_exec FOREIGN KEY (exec_approver_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_leave_dates (start_date, end_date),
  INDEX idx_leave_status (status),
  INDEX idx_leave_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leave_email_tokens (
  token VARCHAR(96) PRIMARY KEY,
  leave_id INT NOT NULL,
  step VARCHAR(24) NOT NULL, -- 'STEP_ADMIN' | 'STEP_EXEC' | 'VIEW_DOC'
  action_type VARCHAR(24) NOT NULL, -- 'APPROVE' | 'REJECT' | 'VIEW_DOC'
  actor_user_id INT NULL,
  used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_let_leave FOREIGN KEY (leave_id) REFERENCES leave_requests(id) ON DELETE CASCADE,
  INDEX idx_let_leave (leave_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed Ghana Statutory Public Holidays (2026 & 2027) — editable by Admin / SYS_ADMIN
INSERT IGNORE INTO public_holidays (holiday_date, name, year) VALUES
  ('2026-01-01', 'New Year''s Day', 2026),
  ('2026-01-07', 'Constitution Day', 2026),
  ('2026-03-06', 'Independence Day', 2026),
  ('2026-04-03', 'Good Friday', 2026),
  ('2026-04-06', 'Easter Monday', 2026),
  ('2026-05-01', 'May Day (Workers'' Day)', 2026),
  ('2026-08-04', 'Founders'' Day', 2026),
  ('2026-09-21', 'Kwame Nkrumah Memorial Day', 2026),
  ('2026-12-04', 'Farmers'' Day', 2026),
  ('2026-12-25', 'Christmas Day', 2026),
  ('2026-12-26', 'Boxing Day', 2026),
  ('2027-01-01', 'New Year''s Day', 2027),
  ('2027-01-07', 'Constitution Day', 2027),
  ('2027-03-06', 'Independence Day', 2027),
  ('2027-03-26', 'Good Friday', 2027),
  ('2027-03-29', 'Easter Monday', 2027),
  ('2027-05-01', 'May Day (Workers'' Day)', 2027),
  ('2027-08-04', 'Founders'' Day', 2027),
  ('2027-09-21', 'Kwame Nkrumah Memorial Day', 2027),
  ('2027-12-03', 'Farmers'' Day', 2027),
  ('2027-12-25', 'Christmas Day', 2027),
  ('2027-12-26', 'Boxing Day', 2027);
