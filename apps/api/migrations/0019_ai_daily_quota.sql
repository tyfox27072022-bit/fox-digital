-- Atomic daily AI quota counter (one row per UTC day).
CREATE TABLE IF NOT EXISTS ai_daily_quota (
  day TEXT PRIMARY KEY,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
