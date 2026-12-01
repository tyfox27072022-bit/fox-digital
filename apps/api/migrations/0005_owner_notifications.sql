CREATE TABLE owner_notifications (
  id TEXT PRIMARY KEY,
  payment_intent_id TEXT NOT NULL UNIQUE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  invoice_number TEXT NOT NULL,
  amount_pence INTEGER NOT NULL CHECK(amount_pence > 0),
  currency TEXT NOT NULL DEFAULT 'gbp',
  email_status TEXT NOT NULL DEFAULT 'pending' CHECK(email_status IN ('pending','sent','failed','not_configured')),
  email_sent_at TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_owner_notifications_created ON owner_notifications(created_at);
