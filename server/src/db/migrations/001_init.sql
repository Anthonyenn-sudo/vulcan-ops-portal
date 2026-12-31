-- =============================================================================
-- Module 0 — Foundational MySQL 8 Schema
-- Target: Hostinger Business Web Hosting (MySQL 8.0+, utf8mb4_unicode_ci)
-- Subsequent modules add numbered migrations: 002_auth.sql, 003_procurement.sql...
-- =============================================================================

CREATE TABLE IF NOT EXISTS entities (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(8) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  accent_hex VARCHAR(16) NOT NULL,
  scope_summary VARCHAR(255) NOT NULL DEFAULT '',
  drive_root_id VARCHAR(128) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS allowed_domains (
  id INT AUTO_INCREMENT PRIMARY KEY,
  domain VARCHAR(120) NOT NULL UNIQUE,
  entity_id INT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_allowed_domains_entity
    FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key VARCHAR(80) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed the 4 Vulcan Group subsidiaries (idempotent)
INSERT IGNORE INTO entities (code, name, accent_hex, scope_summary) VALUES
  ('VCH', 'Vulcan Companies / Holdings', '#1E3A8A', 'Project Advisory, Structuring, Financing & Stakeholder Management'),
  ('SCL', 'Saahene Company Ltd', '#B45309', 'Civil Engineering, Pipeline Construction & Structural Works'),
  ('VNR', 'VNR Ltd', '#0F766E', 'Specialty Coatings, Field Joint Wrapping, Corrosion Control & MRO'),
  ('ALP', 'American Legacy Paints', '#BE123C', 'Architectural & Industrial Coatings Supply & Technical Specification');

-- Seed approved corporate Google Workspace domains (idempotent)
INSERT IGNORE INTO allowed_domains (domain, entity_id, active) VALUES
  ('vulcan.com.gh', (SELECT id FROM entities WHERE code = 'VCH'), 1),
  ('vulcancompanies.com', (SELECT id FROM entities WHERE code = 'VCH'), 1),
  ('vnrltd.com', (SELECT id FROM entities WHERE code = 'VNR'), 1),
  ('americanpaintsgh.com', (SELECT id FROM entities WHERE code = 'ALP'), 1);

-- Seed baseline settings (idempotent)
INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('default_currency', 'GHS'),
  ('digest_time_gmt', '07:30');
