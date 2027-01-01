-- =============================================================================
-- Module 02 Upgrade — Memo Categorization (Cost Type + 10 Reporting Categories)
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

CREATE TABLE IF NOT EXISTS memo_categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  default_cost_type VARCHAR(20) NOT NULL DEFAULT 'OVERHEAD',
  sort_order INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO memo_categories (name, default_cost_type, sort_order, active) VALUES
  ('Utilities', 'OVERHEAD', 1, 1),
  ('Fuel & Fleet', 'OVERHEAD', 2, 1),
  ('Office & Admin', 'OVERHEAD', 3, 1),
  ('Materials & Supplies', 'PROJECT', 4, 1),
  ('Subcontractors & Labor', 'PROJECT', 5, 1),
  ('Equipment & PPE', 'PROJECT', 6, 1),
  ('Professional Services', 'OVERHEAD', 7, 1),
  ('IT & Software', 'OVERHEAD', 8, 1),
  ('Marketing & Sales', 'OVERHEAD', 9, 1),
  ('Other / Misc', 'OVERHEAD', 10, 1);

ALTER TABLE procurement_requests
  ADD COLUMN IF NOT EXISTS cost_type VARCHAR(20) NULL AFTER requires_contract,
  ADD COLUMN IF NOT EXISTS category_id INT NULL AFTER cost_type;
