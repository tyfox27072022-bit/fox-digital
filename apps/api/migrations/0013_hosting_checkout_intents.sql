-- One active hosting checkout intent per hosted site prevents duplicate subscriptions.
CREATE TABLE hosting_checkout_intents (
  id TEXT PRIMARY KEY,
  hosted_site_id TEXT NOT NULL UNIQUE REFERENCES hosted_sites(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','created','completed','failed')),
  stripe_session_id TEXT UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_hosting_checkout_intents_expiry ON hosting_checkout_intents(status, expires_at);
