-- Paid hosting subscriptions, customer self-service access and customer-owned domains.
ALTER TABLE checkout_orders ADD COLUMN lead_id TEXT;
ALTER TABLE checkout_orders ADD COLUMN customer_id TEXT;
ALTER TABLE checkout_orders ADD COLUMN project_id TEXT;
ALTER TABLE checkout_orders ADD COLUMN quote_id TEXT;
ALTER TABLE checkout_orders ADD COLUMN status_token_hash TEXT;
ALTER TABLE checkout_orders ADD COLUMN fulfilment_status TEXT NOT NULL DEFAULT 'pending';

ALTER TABLE hosted_sites ADD COLUMN custom_domain TEXT;
ALTER TABLE hosted_sites ADD COLUMN custom_domain_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE hosted_sites ADD COLUMN manage_token_hash TEXT;
CREATE UNIQUE INDEX idx_hosted_sites_custom_domain ON hosted_sites(custom_domain) WHERE custom_domain IS NOT NULL;

CREATE TABLE hosting_subscriptions (
  id TEXT PRIMARY KEY,
  hosted_site_id TEXT NOT NULL UNIQUE REFERENCES hosted_sites(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL,
  stripe_subscription_id TEXT NOT NULL UNIQUE,
  plan_code TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  last_invoice_id TEXT,
  past_due_since TEXT,
  grace_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_hosting_subscriptions_status ON hosting_subscriptions(status, grace_until);
