-- Recover paid orders if a Worker stops after claiming fulfilment but before completing it.
ALTER TABLE checkout_orders ADD COLUMN fulfilment_started_at TEXT;
