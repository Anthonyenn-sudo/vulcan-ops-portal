-- =============================================================================
-- Module 02 — 3-Quote Procurement & Finance Memo Pipeline
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('usd_to_ghs_rate', '15.50');

CREATE TABLE IF NOT EXISTS ref_counters (
  counter_key VARCHAR(40) PRIMARY KEY,
  last_value INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS procurement_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  entity_id INT NULL,
  is_shared_split TINYINT(1) NOT NULL DEFAULT 0,
  requester_id INT NOT NULL,
  title VARCHAR(220) NOT NULL,
  justification TEXT NULL,
  sole_source_flag TINYINT(1) NOT NULL DEFAULT 0,
  sole_source_reason TEXT NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'PENDING_QUOTE_SELECTION',
  selected_quote_id INT NULL,
  exec_approver_id INT NULL,
  exec_decided_at DATETIME NULL,
  exec_comment TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_pr_entity FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE SET NULL,
  CONSTRAINT fk_pr_requester FOREIGN KEY (requester_id) REFERENCES users(id),
  CONSTRAINT fk_pr_exec FOREIGN KEY (exec_approver_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_pr_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS procurement_entity_splits (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  entity_id INT NOT NULL,
  percentage DECIMAL(5,2) NOT NULL,
  CONSTRAINT fk_pes_req FOREIGN KEY (request_id) REFERENCES procurement_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_pes_entity FOREIGN KEY (entity_id) REFERENCES entities(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_quotes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  vendor_name VARCHAR(180) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  amount DECIMAL(14,2) NOT NULL,
  notes TEXT NULL,
  file_name VARCHAR(255) NULL,
  mime_type VARCHAR(120) NULL,
  storage_path VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vq_req FOREIGN KEY (request_id) REFERENCES procurement_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS finance_memos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL UNIQUE,
  ref_code VARCHAR(40) NOT NULL UNIQUE,
  beneficiary_name VARCHAR(180) NULL,
  payment_details TEXT NOT NULL,
  memo_body TEXT NOT NULL,
  approved_amount DECIMAL(14,2) NULL,
  currency VARCHAR(8) NULL,
  fx_rate_to_ghs DECIMAL(10,4) NULL,
  gm_approver_id INT NULL,
  gm_approved_at DATETIME NULL,
  gm_comment TEXT NULL,
  is_locked TINYINT(1) NOT NULL DEFAULT 0,
  locked_pdf_path VARCHAR(500) NULL,
  finance_paid_by INT NULL,
  finance_paid_at DATETIME NULL,
  payment_reference VARCHAR(120) NULL,
  receipt_file_name VARCHAR(255) NULL,
  receipt_storage_path VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_fm_req FOREIGN KEY (request_id) REFERENCES procurement_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_fm_gm FOREIGN KEY (gm_approver_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_fm_fin FOREIGN KEY (finance_paid_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS approval_audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  module VARCHAR(40) NOT NULL,
  record_id INT NOT NULL,
  actor_id INT NOT NULL,
  action VARCHAR(80) NOT NULL,
  is_exec_override TINYINT(1) NOT NULL DEFAULT 0,
  comment TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id),
  INDEX idx_audit_record (module, record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
