CREATE TABLE discord_order_keys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  reserved_interaction_id TEXT,
  guild_id TEXT,
  used_by_user_id TEXT,
  email_status TEXT NOT NULL DEFAULT 'pending' CHECK(email_status IN ('pending','sent','failed','not_configured')),
  revoked_at TEXT
);
CREATE UNIQUE INDEX idx_discord_order_active_project ON discord_order_keys(project_id)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX idx_discord_order_project ON discord_order_keys(project_id, created_at);

CREATE TABLE discord_interactions (
  interaction_id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL REFERENCES discord_order_keys(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('processing','partial','done','failed','rejected')),
  detail TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_discord_interactions_project ON discord_interactions(project_id, created_at);

