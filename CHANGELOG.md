# Changelog

## 2026-12-01 — site refresh and Stripe live payments

- Refreshed the public homepage and mobile layout; added clearer services, process, and quote sections.
- Added a geometric fox logo and two-sided business-card SVGs using the website's navy and orange palette.
- Added live-only Stripe Checkout links for issued invoices, webhook-based payment records, monthly site-care subscriptions, and customer self-service billing.
- Added D1 records for Stripe customers, subscriptions, sessions, and webhook events. API and webhook secrets stay in Cloudflare Worker secrets.
- Kept Stripe Connect and Stripe Tax out of Fox Digital's setup. Clients use their own Stripe accounts on handed-over sites.
- Added Windows/Cloudflare setup instructions and local signature/mode/form tests.

## Verification

- `node --test test/flow.test.mjs test/stripe.test.mjs`: 15 passed.
- `node scripts/build.mjs`: succeeded; it still warns that `legalName`, `businessAddress`, and `contactEmail` need owner values.
- No live Stripe object or charge was created. Production deployment and Stripe credential/webhook setup are not yet complete.
