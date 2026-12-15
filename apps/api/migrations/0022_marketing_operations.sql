-- Campaign planning, scheduled publishing records and first-party performance reporting.
-- OAuth tokens and API secrets must never be stored in D1.
CREATE TABLE marketing_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','paused','complete')),
  starts_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE marketing_content ADD COLUMN campaign_id TEXT REFERENCES marketing_campaigns(id);
ALTER TABLE marketing_content ADD COLUMN scheduled_at TEXT;
ALTER TABLE marketing_content ADD COLUMN published_url TEXT;
CREATE INDEX idx_marketing_schedule ON marketing_content(status, scheduled_at);

CREATE TABLE marketing_publications (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL REFERENCES marketing_content(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','manual_required','published','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  external_post_id TEXT,
  published_url TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(content_id)
);
CREATE INDEX idx_marketing_publications_due ON marketing_publications(status, scheduled_at);

CREATE TABLE marketing_metrics (
  id TEXT PRIMARY KEY,
  content_id TEXT REFERENCES marketing_content(id) ON DELETE SET NULL,
  campaign_id TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  metric_date TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0 CHECK(impressions >= 0),
  clicks INTEGER NOT NULL DEFAULT 0 CHECK(clicks >= 0),
  leads INTEGER NOT NULL DEFAULT 0 CHECK(leads >= 0),
  conversions INTEGER NOT NULL DEFAULT 0 CHECK(conversions >= 0),
  spend_pence INTEGER NOT NULL DEFAULT 0 CHECK(spend_pence = 0),
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_marketing_metrics_date ON marketing_metrics(metric_date);

CREATE TABLE marketing_reports (
  id TEXT PRIMARY KEY,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(period_start, period_end)
);

CREATE TABLE marketing_insights (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  findings TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE marketing_assets (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL UNIQUE REFERENCES marketing_content(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL DEFAULT 'image/svg+xml',
  svg_content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE marketing_connections (
  provider TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'not_connected' CHECK(status IN ('not_connected','connected','needs_review','disabled')),
  account_label TEXT,
  scopes TEXT NOT NULL DEFAULT '[]',
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE marketing_connections ADD COLUMN api_verified_at TEXT;
CREATE TABLE marketing_oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  purpose TEXT NOT NULL,
  scopes TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE marketing_credentials (
  provider TEXT PRIMARY KEY,
  refresh_token_ciphertext TEXT NOT NULL,
  refresh_token_iv TEXT NOT NULL,
  account_label TEXT,
  scopes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO marketing_connections (provider, status, created_at, updated_at) VALUES
  ('own_site','not_connected',datetime('now'),datetime('now')),
  ('reddit','not_connected',datetime('now'),datetime('now')),
  ('classifieds','not_connected',datetime('now'),datetime('now')),
  ('facebook','not_connected',datetime('now'),datetime('now')),
  ('instagram','not_connected',datetime('now'),datetime('now')),
  ('tiktok','not_connected',datetime('now'),datetime('now')),
  ('linkedin','not_connected',datetime('now'),datetime('now')),
  ('x','not_connected',datetime('now'),datetime('now')),
  ('google_business','not_connected',datetime('now'),datetime('now')),
  ('google_search_console','not_connected',datetime('now'),datetime('now')),
  ('google_analytics','not_connected',datetime('now'),datetime('now')),
  ('google_ads','not_connected',datetime('now'),datetime('now'));
