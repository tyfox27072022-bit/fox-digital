-- Fence queue attempts so a worker whose lease was reclaimed cannot complete a newer claim.
ALTER TABLE agent_work_queue ADD COLUMN claim_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_queue_claim_token
  ON agent_work_queue(claim_token)
  WHERE claim_token IS NOT NULL;
