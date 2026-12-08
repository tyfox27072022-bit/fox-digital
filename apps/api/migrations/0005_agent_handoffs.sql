-- Durable, auditable agent-to-agent handoffs. Messages are internal only.
CREATE TABLE agent_messages (
  id TEXT PRIMARY KEY,
  goal_id TEXT REFERENCES business_goals(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES orchestration_tasks(id) ON DELETE SET NULL,
  from_agent TEXT NOT NULL,
  to_agent TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread',
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX idx_agent_messages_inbox ON agent_messages(to_agent,status,created_at);
