-- Stripe state is stored separately from secrets. API and webhook keys are Cloudflare secrets.
ALTER TABLE invoices ADD COLUMN stripe_checkout_session_id TEXT;
ALTER TABLE invoices ADD COLUMN stripe_checkout_url TEXT;
ALTER TABLE invoices ADD COLUMN stripe_checkout_expires_at INTEGER;
ALTER TABLE invoices ADD COLUMN stripe_checkout_amount INTEGER;

ALTER TABLE payments ADD COLUMN stripe_payment_intent_id TEXT;
CREATE UNIQUE INDEX idx_payments_stripe_intent ON payments(stripe_payment_intent_id);

CREATE TABLE stripe_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE stripe_customers (
  customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE stripe_subscriptions (
  stripe_subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  stripe_customer_id TEXT NOT NULL,
  status TEXT NOT NULL,
  monthly_amount INTEGER NOT NULL DEFAULT 0,
  event_created INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_stripe_subscriptions_customer ON stripe_subscriptions(customer_id, status);

CREATE TABLE stripe_subscription_checkouts (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  checkout_session_id TEXT NOT NULL,
  checkout_url TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
