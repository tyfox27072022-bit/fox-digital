-- Fence queue-state transitions to the worker invocation that owns the lease.
ALTER TABLE agent_work_queue ADD COLUMN claim_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_queue_claim_token
  ON agent_work_queue(claim_token)
  WHERE claim_token IS NOT NULL;
