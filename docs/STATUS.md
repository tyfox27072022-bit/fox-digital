# Verification status

Last checked: 3 December 2026.

## Live deployment

- Public Worker: https://fox-digital.quinnlanfox20.workers.dev/
- Owner dashboard: https://fox-digital.quinnlanfox20.workers.dev/app/
- Repository: https://github.com/tyfox27072022-bit/fox-digital, branch `main`.
- Cloudflare Workers Builds completed the latest build for commit `a2f7dac4e12e43ce69907acd2bfd9b27f8514e66` with `build_outcome=success` (build `f8c0112d-d211-425b-b723-5c4b53ad70e5`).
- Cloudflare reports the latest 100%-traffic Worker deployment was created 2 December 2026 at 01:45 UTC (deployment `9bd55930-e47c-4471-ae06-d96a59d8e2ff`).
- Public trader details are configured in `site.config.json` and included in the generated site. The supplied business address is also present in the public GitHub repository.
- Production D1 was queried read-only on 3 December: the expected application tables are present, including `d1_migrations`, `checkout_orders`, `stripe_webhook_events`, `stripe_customers`, `stripe_subscriptions` and the lead/customer/project tables. Preview D1 also contains the expected app tables. No application records were read or changed during this check.
- There is one existing owner account. Do not repeat first-time setup or reset it.
- A browser-level visual and end-to-end enquiry test has not been completed. The public URL could not be independently loaded through the available verification path, so deployment success must not be confused with a full user-journey test.

## Automated tests

- GitHub Actions run #268 for PR #23 passed on both Ubuntu and Windows; both `npm test` and `npm run build` succeeded.
- GitHub Actions run #275 for PR #24 passed on both Ubuntu and Windows; both `npm test` and `npm run build` succeeded.
- The checkout webhook validates order metadata, client reference, amount, currency and session ID before marking an order paid or failed. Early-webhook race protection and delayed-payment handling are retained.
- The per-email checkout throttle allows at most five checkout-session creation attempts per normalized email in a rolling hour. It is not a substitute for edge-level rate limiting or fraud monitoring.
- No live Stripe Checkout session, payment, subscription, refund, dispute or webhook delivery has been created during verification.

## Current production configuration

- Present: Cloudflare Workers AI binding `AI`, D1 binding `DB`, `AI_DAILY_LIMIT=40`, `PBKDF2_ITERATIONS=100000`, Discord application/public-key settings, and secret bindings for authentication, Discord, Gemini, Groq, Stripe and setup. The configured secret names were checked without reading secret values.
- `EXTERNAL_AI_ENABLED=1` is configured. Groq and Gemini API key bindings are present. Provider API calls have not been tested, and provider billing, quotas, retention and data-processing settings still need owner review.
- `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` bindings are present. The owner confirmed that the existing secret and webhook secret are for the same Stripe account/endpoint, but Cloudflare does not allow the secret values to be read back, so this has not been independently verified from the stored values.
- Because the Stripe keys are configured, the public checkout route may now create live Checkout Sessions. It has not been tested end-to-end. Do not invite customers to pay until a separately approved Stripe test-mode plan, webhook verification and customer-facing checkout review are completed.
- Secret values were not read or disclosed.

## Latest checks on 3 December 2026

- Cloudflare confirms the `fox-digital` Worker is deployed at 100% traffic and has observability enabled.
- Production and preview D1 schemas were checked read-only; the expected tables exist in both databases.
- Secret binding names are present, but their values cannot be read back and their correctness must be verified through safe provider-side checks.
- A browser-level test of the live site and full enquiry/payment journey is still outstanding; deployment health alone does not prove the customer journey works.

## Remaining launch work

1. Complete a browser-level check of the public pages, mobile layout, quote form, dashboard login and enquiry flow.
2. Review the live checkout in Stripe test mode and verify webhook delivery, payment state transitions, refunds/cancellations and subscription lifecycle before accepting customer payments. Do not use live payment methods for testing.
3. Review the privacy notice and terms against the real service, AI provider data flows, cancellation/refund process and customer support process. Consider qualified UK legal/accounting advice.
4. Complete the ICO fee self-assessment, HMRC/self-employment checks and any applicable record-keeping obligations.
5. Review Groq and Gemini account billing/quotas and their current privacy/data-processing terms before processing customer enquiries through them.
6. Add edge-level rate limiting and monitoring for public enquiry and checkout endpoints.
7. Verify backups, restore procedure, owner account recovery, Discord integration and any scheduled jobs before relying on them operationally.

## Known product limits

- Dashboard lists show the latest 100 rows.
- Website packs currently generate a single page with sections rather than multiple separate pages.
- Automation output is a starter implementation and needs adaptation.
- Quotes and lead scores use simple rules and require human review.
- Invoices are printable HTML; use the browser print-to-PDF function.
- There is one owner account and no password-reset email flow.
- Windows PowerShell setup/deployment scripts, ZIP packaging, live Discord API integration, Android/Capacitor build, cron execution, free-plan CPU usage and current browser rendering need dedicated verification.
- No real customer onboarding or service delivery has been completed as part of these checks.
