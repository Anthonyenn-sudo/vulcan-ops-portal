-- =============================================================================
-- Module 01 — Identity, Google Workspace Auth & Role Matrix
-- Target: Hostinger MariaDB / MySQL 8 (utf8mb4_unicode_ci)
-- =============================================================================

-- Sync allowed corporate domains strictly to Vulcan Group workspaces
UPDATE allowed_domains SET active = 0 WHERE domain = 'vulcancompanies.com';

INSERT INTO allowed_domains (domain, entity_id, active)
VALUES ('saahene.com', (SELECT id FROM entities WHERE code = 'SCL'), 1)
ON DUPLICATE KEY UPDATE active = 1, entity_id = (SELECT id FROM entities WHERE code = 'SCL');

UPDATE allowed_domains SET active = 1 WHERE domain IN ('vulcan.com.gh', 'vnrltd.com', 'americanpaintsgh.com', 'saahene.com');

-- Users (1 human = 1 login across all assigned subsidiaries)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  google_sub VARCHAR(128) NULL UNIQUE,
  primary_email VARCHAR(190) NOT NULL UNIQUE,
  aliases_json TEXT NOT NULL,
  name VARCHAR(140) NOT NULL,
  job_title VARCHAR(140) NOT NULL DEFAULT 'Team Member',
  avatar_url VARCHAR(500) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_entities (
  user_id INT NOT NULL,
  entity_id INT NOT NULL,
  PRIMARY KEY (user_id, entity_id),
  CONSTRAINT fk_ue_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ue_entity FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL,
  role VARCHAR(32) NOT NULL,
  PRIMARY KEY (user_id, role),
  CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id INT NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_sessions_user (user_id),
  INDEX idx_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
