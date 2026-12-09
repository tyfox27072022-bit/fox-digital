-- Explicit dependency links let the coordinator sequence specialist hand-offs.
ALTER TABLE agent_work_queue ADD COLUMN depends_on_id TEXT REFERENCES agent_work_queue(id);
CREATE INDEX IF NOT EXISTS idx_agent_queue_dependency ON agent_work_queue(depends_on_id, status);
