# Changelog

## 2026-12-01 - Paid Discord server setup

- Added signed `/foxsetup` interactions for an approved Discord server plan. The command requires Manage Server or Administrator and uses the official Bot API.
- A delivered order becomes eligible only when every invoice, including the final invoice, is paid. Its random 30-day key is emailed through Resend and only an HMAC is stored.
- Keys are one-use, replay-protected, bound to the first server attempted, and may resume partial setup on that same server. Owners can issue a replacement key for a fully paid order.
- Added migration `0007_discord_order_keys.sql`, command registration helper, owner dashboard controls, Windows setup documentation, and mocked payment/signature/permission/retry tests.
- No live Discord server, email, or payment was used for verification. Cloudflare configuration and production migration/deployment remain pending.

## 2026-12-01 â€” site refresh and Stripe live payments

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

## 2026-12-01 â€” Google discovery and AI handoff

- Added canonical and social sharing metadata, Organization JSON-LD, `robots.txt`, and a public-page sitemap; private status and owner pages are marked noindex.
- Added an optional Search Console verification-token setting and documented the steps to submit the sitemap after deployment.
- Added three SEO/security-output regression checks and separate implementation/review briefs for Grok and Claude covering the requested OTP, customer account, payment alert, Discord order key, and dashboard work.
- At the time of this entry, these items remained requested implementation work. See the later owner security/customer accounts entry for the candidate implementation and `docs/STATUS.md` for what is and is not verified in production.

## 2026-12-01 — Search Console handoff

- Created the Search Console URL-prefix property and added its public verification meta value to the local build configuration. Verification and sitemap submission remain pending deployment.


## 2026-12-01 - Owner security and customer accounts

- Added owner email one-time-code sign-in through Resend, one-hour Secure/HttpOnly sessions, rate limits, replay/expiry checks, same-origin write protection, and server-side session revocation.
- Added private owner payment alerts with an inbox, read acknowledgements, and idempotent email retries after verified Stripe payment webhooks.
- Added verified-email customer accounts with secure sessions, password lockout/change, scoped order and invoice views, new order requests, hosted invoice payment, and Stripe Billing Portal links for eligible subscriptions.
- Added the private `/account.html` customer page. It is noindex and omitted from the public sitemap. Updated privacy copy for account, email and session-cookie processing.
- Added D1 migrations `0004_auth_security.sql`, `0005_owner_notifications.sql`, and `0006_customer_accounts.sql`, Windows deploy-helper secret setup, regression tests, and current handoff/verification notes.
- These features are local candidate code only. Resend and Stripe are mocked in tests; no production secrets were added, no real email/payment was sent, and no Worker deployment was performed.

## Verification

- `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs test/auth.test.mjs`: 27 passed.
- `node scripts/build.mjs`: succeeded; it still warns that `legalName`, `businessAddress`, and `contactEmail` must be supplied before publishing.
- `node --check scripts/deploy.mjs`: succeeded. Cloudflare migrations, secret setup, and live deployment remain unverified.

