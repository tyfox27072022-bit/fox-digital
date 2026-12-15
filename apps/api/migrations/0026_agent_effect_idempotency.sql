-- Deduplicate database effects when a queue lease expires after a specialist
-- has written its result but before the queue row is acknowledged.
ALTER TABLE quotes ADD COLUMN agent_dedupe_key TEXT;
CREATE UNIQUE INDEX idx_quotes_agent_dedupe ON quotes(agent_dedupe_key) WHERE agent_dedupe_key IS NOT NULL;
CREATE UNIQUE INDEX idx_quotes_one_open_per_lead ON quotes(lead_id) WHERE status IN ('draft','sent');

ALTER TABLE messages ADD COLUMN agent_dedupe_key TEXT;
CREATE UNIQUE INDEX idx_messages_agent_dedupe ON messages(agent_dedupe_key) WHERE agent_dedupe_key IS NOT NULL;

ALTER TABLE marketing_content ADD COLUMN agent_dedupe_key TEXT;
CREATE UNIQUE INDEX idx_marketing_agent_dedupe ON marketing_content(agent_dedupe_key) WHERE agent_dedupe_key IS NOT NULL;

ALTER TABLE projects ADD COLUMN build_claim_token TEXT;
ALTER TABLE projects ADD COLUMN build_locked_at TEXT;
CREATE UNIQUE INDEX idx_projects_build_claim_token ON projects(build_claim_token) WHERE build_claim_token IS NOT NULL;

-- Successful queue execution receipts allow a reclaimed task to finish its
-- queue transition without running the specialist a second time.
CREATE TABLE agent_task_completions (
  dedupe_key TEXT PRIMARY KEY,
  step_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('done','skipped')),
  summary TEXT NOT NULL,
  completed_at TEXT NOT NULL
);
