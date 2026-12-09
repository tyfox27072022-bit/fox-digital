-- Cumulative accounting (ledger) refunds in pence. Gate concurrent refunds:
-- UPDATE ... SET accounting_refunded = accounting_refunded + ? WHERE accounting_refunded + ? <= collected
ALTER TABLE invoices ADD COLUMN accounting_refunded INTEGER NOT NULL DEFAULT 0;
