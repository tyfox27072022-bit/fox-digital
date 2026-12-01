# Verification status

Last checked: 2 December 2026. This document separates confirmed deployment and automated test results from configuration and launch work that remains outstanding.

## Live deployment

- Public Worker: https://fox-digital.quinnlanfox20.workers.dev/
- Owner dashboard: https://fox-digital.quinnlanfox20.workers.dev/app/
- Repository: https://github.com/tyfox27072022-bit/fox-digital, branch `main`.
- Cloudflare Workers Builds is connected to `main`. The build for PR #23 merge commit `42687747844d03b9cb68eafe645d4aa0b3b57165` completed with `build_outcome=success` (build `91390154-5049-4bee-b89c-564a0fc50788`). Cloudflare may show older successful builds as `stopped` when superseded; use the explicit outcome.
- The PR #23 security fix is therefore included in the successful Worker build.
- Production D1 includes `d1_migrations`, `checkout_orders`, and `stripe_webhook_events`. Migrations 0008 and 0009 were previously confirmed recorded as applied.
- There is one existing owner account. Do not repeat first-time setup or reset it.
- A browser-level visual check has not been completed.

## Automated tests

- GitHub Actions run #268 for PR #23 passed on both `ubuntu-latest` and `windows-latest`. Both jobs completed `npm test` and `npm run build` successfully.
- PR #23 added exact order-reference, amount and currency matching before a verified Stripe Checkout Session webhook can mark an order paid or failed. It retains the early-webhook race protection and delayed-payment handling.
- No live Stripe Checkout session, payment, subscription, refund, dispute or webhook delivery was created during testing.
- PR #24 merged the checkout email-rate-limit improvement. GitHub Actions run #275 passed on both Ubuntu and Windows, including `npm test` and `npm run build`. The Cloudflare Workers Build for merge commit `ac860fa4e68e951fac642c655ab68fa2aac2c7b7` was queued when last checked; do not treat the new rate limit as live until that build reports `build_outcome=success`.

## Current production Worker configuration

- Present: Cloudflare Workers AI binding `AI`, D1 binding `DB`, `AI_DAILY_LIMIT=40`, `PBKDF2_ITERATIONS=100000`, Discord application/public-key settings, and secret bindings for authentication, Discord, Gemini, Groq, Stripe and setup.
- `EXTERNAL_AI_ENABLED` is absent. Groq and Gemini routing is therefore disabled; their secret bindings alone do not enable those providers. Cloudflare Workers AI remains bound.
- `STRIPE_PUBLISHABLE_KEY` is absent. Embedded checkout deliberately returns a not-ready response until a genuine publishable key is configured.
- Secret values were not read or disclosed.

## Stripe and checkout

- The live Stripe account and webhook endpoint were previously inspected read-only. The endpoint was configured for the event types handled by the Worker.
- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` exist as secret bindings. Their values cannot be read back, so this check cannot confirm that they match the intended Stripe account and endpoint.
- Checkout prices and service codes come from the server-side catalogue; browser-supplied prices are not trusted. Website Care is a separate monthly subscription. Qualifying one-off projects use the configured deposit.
- Checkout Session webhooks now require matching metadata order ID, `client_reference_id`, exact amount, currency, and the existing-or-unset session ID before changing the order state. A late failure cannot downgrade an already-paid order.
- The webhook inbox is an idempotent event log for review. An inbox row alone does not prove that an invoice, refund or subscription has been reconciled.
- Do not enable checkout until the genuine publishable key is configured and the secret/webhook-secret pairing has been verified.
- No live payment operations were performed.

## Public launch blockers

- `legalName`, `businessAddress` and `contactEmail` in `site.config.json` are blank. The site generator warns not to publish until trader details are complete. Consider an appropriate service address if you do not want your home address public. Do not put private details into the public repository without considering that exposure.
- Public static pages take these details from `site.config.json` at build time. Dashboard settings do not automatically update those built pages.
- The genuine matching Stripe publishable key is missing.
- Confirm the live Stripe secret and webhook signing secret belong to the intended account and endpoint before enabling checkout.
- Review the privacy notice, terms, cancellation process, ICO fee assessment and HMRC obligations for the actual business before taking customers.
- Do not advertise checkout as ready or accept customer payments until the blockers above are cleared.

## Known product limits and remaining verification

- Dashboard lists show the latest 100 rows.
- Website packs currently generate a single page with sections rather than multiple separate pages.
- Automation output is a starter implementation and needs adaptation.
- Quotes and lead scores use simple rules and require human review.
- Invoices are printable HTML; use the browser print-to-PDF function.
- There is one owner account and no password-reset email flow.
- Windows PowerShell setup/deployment scripts, ZIP packaging, live Discord API integration, Android/Capacitor build, cron execution, free-plan CPU usage and current browser rendering need dedicated verification.
- No real customer onboarding or service delivery has been completed as part of these checks.
