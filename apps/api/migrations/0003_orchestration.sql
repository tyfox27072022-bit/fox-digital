-- FoxDigitalAI business orchestration foundation. No provider credentials or spend permissions are stored here.
CREATE TABLE business_goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE orchestration_tasks (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES business_goals(id) ON DELETE CASCADE,
  agent_code TEXT NOT NULL,
  step_code TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  result TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT
);
CREATE INDEX idx_orchestration_queue ON orchestration_tasks(status, created_at);
CREATE TABLE agent_memory (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  memory_value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(scope, memory_key)
);
