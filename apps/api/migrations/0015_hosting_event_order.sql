-- Track Stripe event ordering so delayed webhooks cannot roll subscription state backwards.
ALTER TABLE hosting_subscriptions ADD COLUMN last_stripe_event_created INTEGER;
