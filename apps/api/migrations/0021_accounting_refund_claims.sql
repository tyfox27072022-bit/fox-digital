-- Recoverable reservation for accounting (ledger-only) refunds.
-- payment_id is always refund-${approvalId} and matches payments.id when ledgered.
CREATE TABLE IF NOT EXISTS accounting_refund_claims (
  payment_id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL CHECK (status IN ('claimed', 'reserved', 'ledgered', 'released')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refund_claims_invoice ON accounting_refund_claims (invoice_id);
