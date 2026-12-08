-- Default-deny operating policy. No spend or external action is enabled by this migration.
CREATE TABLE operating_policy (
  policy_key TEXT PRIMARY KEY,
  policy_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO operating_policy (policy_key,policy_value,updated_at) VALUES
  ('monthly_budget_pence','0',datetime('now')),
  ('provider_calls_enabled','0',datetime('now')),
  ('external_actions_enabled','0',datetime('now')),
  ('production_deployments_enabled','0',datetime('now'));

CREATE TABLE agent_permissions (
  agent_code TEXT NOT NULL,
  permission_code TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(agent_code,permission_code)
);
INSERT INTO agent_permissions (agent_code,permission_code,enabled,updated_at)
SELECT code, permission, 0, datetime('now')
FROM agents
CROSS JOIN (
  SELECT 'read_business_data' AS permission
  UNION ALL SELECT 'write_internal_drafts'
  UNION ALL SELECT 'contact_customers'
  UNION ALL SELECT 'publish_content'
  UNION ALL SELECT 'spend_money'
  UNION ALL SELECT 'deploy_production'
) permissions;
