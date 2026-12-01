# Verification status

## Verified in the live environment (2 December 2026)

- Fox Digital Worker is deployed at `https://fox-digital.quinnlanfox20.workers.dev`.
- Cloudflare Workers Builds is connected to the GitHub repository's `main` branch.
- The latest confirmed successful deployment is still commit `c39f8d2a9d4d18537be28e188a75b0249af7906d` (PR #18). PR #20, merged as `d3c441927ba7fe8474d4d2eeed041d2f93360885`, adds a fix for a webhook/session-persistence race and a regression test. Its Cloudflare build `12241cd0-fe3c-4397-ab84-2f3db7abb67c` was still queued at the time of this check; do not treat PR #20 as deployed until its build outcome is successful.
- Earlier successful builds also completed `npm run build`, read the generated public assets from `dist/public`, and completed `npx wrangler deploy`; the resulting Worker version received 100% of traffic. The latest build record reports success; no separate browser-level verification was performed for that build.
- The Worker is configured with the D1 database and static asset binding. The public site is served at `/`, the owner dashboard at `/app/`, and API routes at `/api/`.
- Production D1 contains the checkout orders table and Stripe webhook inbox table; the migration history includes migrations `0008` and `0009`.
- The production database contains one owner user. The initial owner account has therefore already been created; do not repeat first-time setup or reset the account unless deliberately requested.
- External AI routing is enabled. Previous live D1 audit records showed successful responses from Groq using `openai/gpt-oss-120b`. Gemini is configured as a fallback but has not been independently forced and verified.
- Read-only inspection of the connected Stripe account confirmed the configured live payment links are active, in GBP, and match the fixed prices in `packages/shared/pricing.js`. These legacy links are no longer used by the public catalogue.
- The Stripe webhook destination was configured with the required event types. Its signing secret is stored as a Cloudflare Worker secret, but the secret value cannot be read back to independently verify that it matches the endpoint.
- The latest read-only Worker settings inspection did not find a `STRIPE_PUBLISHABLE_KEY` binding. A genuine publishable key must be copied from the Stripe Dashboard and configured as a Worker variable before embedded checkout can be used.
- These checks did not create a payment, subscription, refund, or other Stripe transaction.

## Tested (historical verification)

- 6 end-to-end tests: real Worker code and migrations on Node's SQLite (D1 stand-in), full enquiry-to-payment flow, security checks, emergency stop, query limits, Discord logic against a fake Discord API.
- Browser run (Chromium): enquiry form, status page, owner setup, full cycle, every dashboard section opens, ZIP download, phone width.
- GitHub Actions CI for PR #8 passed on Ubuntu and Windows.
- PR #18 adds a regression test for delayed payment failure/success ordering. PR #20 adds a regression test for a successful webhook arriving before the Checkout Session ID is saved. The GitHub connector returned no workflow runs and no combined status checks for PR #20's merge commit at the time of this verification; neither test is confirmed as executed by CI.

## Not tested

- Gemini fallback response in a live request.
- Real Stripe webhook delivery or automatic payment reconciliation.
- The PR #20 webhook/session race fix has not yet been confirmed deployed or run through CI.
- Live embedded checkout has not been tested and must not yet be advertised as ready for customer payments.
- Remote D1 migration execution through Wrangler and cron execution after deployment.
- CPU time against the free 10 ms limit.
- PowerShell scripts and ZIP packaging on Windows 11.
- Live Discord API.
- Android install and Capacitor build.
- Browser-level verification of the current live public site and dashboard was not performed during this deployment check.

## Launch blockers and known limits

- The genuine live Stripe publishable key is not configured as `STRIPE_PUBLISHABLE_KEY`. It must be copied from the Fox Digital Stripe Dashboard and added as a Worker variable. Do not invent a key or expose the secret key.
- Public trader details in `site.config.json` are blank. Do not launch the public trading site until the legal name, appropriate UK business address and contact email are completed and the privacy/terms text has been checked.
- The public site reads its trader details from `site.config.json` at build time. Dashboard settings changes are approval-gated database settings and do not automatically update the static public pages; update the configuration and redeploy for public-site changes.
- The new embedded checkout creates individual checkout orders. A verified checkout-session webhook marks an order paid only when its order metadata matches and its session ID either matches the stored ID or is being attached to an order that has no session ID yet. Existing invoice reconciliation remains a separate workflow.
- Dashboard lists show the latest 100 rows.
- Website packs are a single page. AI drafts the main text when deployed; check it. Contact and legal details may still be placeholders. "Pages" in the brief become sections.
- Automation output is a starter stub to adapt.
- Quotes and lead scores are simple rules: review each one.
- Invoices are printable HTML (print to PDF).
- Single owner account; no password reset email (see DEPLOY.md to reset).
