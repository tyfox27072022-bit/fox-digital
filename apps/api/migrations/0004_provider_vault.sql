-- Provider credentials are envelope-encrypted by the Worker; plaintext API keys never enter D1.
CREATE TABLE provider_credentials (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  model TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  nonce TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  monthly_budget_pence INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(provider,label)
);
CREATE TABLE provider_usage (
  id TEXT PRIMARY KEY,
  credential_id TEXT NOT NULL REFERENCES provider_credentials(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  estimated_cost_pence INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
