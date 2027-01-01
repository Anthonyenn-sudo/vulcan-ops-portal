-- =============================================================================
-- Email Action Tokens — Single-decision signed links for Executive quote review
-- & inline quote previews (invalidated immediately once a decision is made)
-- =============================================================================

CREATE TABLE IF NOT EXISTS email_action_tokens (
  token VARCHAR(96) PRIMARY KEY,
  request_id INT NOT NULL,
  quote_id INT NULL,
  action_type VARCHAR(32) NOT NULL, -- 'SELECT_QUOTE' | 'REJECT_QUOTES' | 'VIEW_QUOTE'
  actor_user_id INT NULL,
  used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_eat_req FOREIGN KEY (request_id) REFERENCES procurement_requests(id) ON DELETE CASCADE,
  INDEX idx_eat_req (request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
