-- Customer orders created from the on-site catalogue and paid through embedded Stripe Checkout.
CREATE TABLE checkout_orders (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  business_name TEXT NOT NULL,
  items TEXT NOT NULL,
  total INTEGER NOT NULL CHECK(total > 0),
  contract_total INTEGER NOT NULL CHECK(contract_total > 0),
  currency TEXT NOT NULL DEFAULT 'gbp',
  status TEXT NOT NULL DEFAULT 'pending_payment',
  stripe_session_id TEXT UNIQUE,
  stripe_customer_id TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX idx_checkout_orders_status ON checkout_orders(status, created_at);
CREATE INDEX idx_checkout_orders_email ON checkout_orders(email, created_at);
