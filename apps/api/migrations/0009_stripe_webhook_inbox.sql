-- Verified Stripe webhook inbox. Events are stored once and reviewed before any invoice is marked paid.
CREATE TABLE stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  object_id TEXT,
  object_type TEXT,
  amount INTEGER,
  currency TEXT,
  payment_status TEXT,
  customer_id TEXT,
  customer_email TEXT,
  payment_link_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  payload_summary TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_review',
  received_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX idx_stripe_webhook_status ON stripe_webhook_events(status, received_at);
