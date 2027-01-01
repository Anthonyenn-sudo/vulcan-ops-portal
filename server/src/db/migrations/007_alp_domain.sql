-- =============================================================================
-- Add americanpaintsghana.com to allowed Google Workspace domains (ALP)
-- =============================================================================

INSERT INTO allowed_domains (domain, entity_id, active)
VALUES ('americanpaintsghana.com', (SELECT id FROM entities WHERE code = 'ALP'), 1)
ON DUPLICATE KEY UPDATE active = 1, entity_id = (SELECT id FROM entities WHERE code = 'ALP');
