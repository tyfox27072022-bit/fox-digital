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

## 2026-12-01 — Google discovery and AI handoff

- Added canonical and social sharing metadata, Organization JSON-LD, `robots.txt`, and a public-page sitemap; private status and owner pages are marked noindex.
- Added an optional Search Console verification-token setting and documented the steps to submit the sitemap after deployment.
- Added three SEO/security-output regression checks and separate implementation/review briefs for Grok and Claude covering the requested OTP, customer account, payment alert, Discord order key, and dashboard work.
- These account, email, Discord interaction, and owner-notification features remain requested implementation work; they are not claimed as working in this candidate.

## 2026-12-01 � Search Console handoff

- Created the Search Console URL-prefix property and added its public verification meta value to the local build configuration. Verification and sitemap submission remain pending deployment.

