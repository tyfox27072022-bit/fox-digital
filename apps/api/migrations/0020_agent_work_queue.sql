-- Durable, idempotent queue for deterministic specialist-agent work.
CREATE TABLE IF NOT EXISTS agent_work_queue (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  step_name TEXT NOT NULL,
  agent_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  available_at TEXT NOT NULL,
  locked_at TEXT,
  last_error TEXT,
  result_summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_queue_ready ON agent_work_queue(status, available_at, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_queue_agent ON agent_work_queue(agent_code, created_at);
