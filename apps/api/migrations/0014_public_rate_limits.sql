-- Public customer actions use hourly hashed rate-limit keys.
-- Neither raw IP addresses nor customer tokens are stored in this table.
CREATE TABLE IF NOT EXISTS public_rate_limits (
  key_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_hash, window_start)
);
CREATE INDEX IF NOT EXISTS idx_public_rate_limits_window ON public_rate_limits(window_start);
