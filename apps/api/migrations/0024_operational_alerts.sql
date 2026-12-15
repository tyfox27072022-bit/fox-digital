CREATE TABLE operational_alerts (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK(category IN ('api_error','database_error','scheduled_job','queue_failure','auth_anomaly','integration_failure')),
  summary TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX idx_operational_alerts_status ON operational_alerts(status,last_seen DESC);
