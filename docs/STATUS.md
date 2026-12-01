# Verification status

Last checked: 2 December 2026. This file distinguishes read-only live checks from tests that have actually run.

## Live deployment and infrastructure

- Public Worker: https://fox-digital.quinnlanfox20.workers.dev/
- Owner dashboard: https://fox-digital.quinnlanfox20.workers.dev/app/
- GitHub repository: https://github.com/tyfox27072022-bit/fox-digital (branch: `main`).
- Cloudflare Workers Builds is connected to `main`. The build for commit `fdadf9b46149dee7f667373658a1e72c168ee423` (PR #21) has build outcome `success` (build `ac30a91c-0037-4d0f-9153-923b17ae81fd`). Cloudflare reports the build status as `stopped` because later builds supersede earlier ones; its explicit outcome is successful.
- The preceding code build for PR #20 commit `d3c441927ba7fe8474d4d2eeed041d2f93360885` also has outcome `success`. This confirms the webhook/session race fix was included in a successful Worker build.
- The Worker uses the `DB` D1 binding and static assets from `dist/public`; API routes are routed through the Worker.
- Production D1 contains `d1_migrations`, `checkout_orders`, and `stripe_webhook_events`. Migrations 0008 and 0009 were previously confirmed recorded as applied. This check confirmed the three tables exist, but did not re-read the complete migration ledger.
- The production database has one owner account. Do not repeat first-time setup or reset the account.
- No browser-level visual check was performed in this verification.

## Current Worker bindings (names and non-secret values only)

- Present: `AI`, `DB`, `AI_DAILY_LIMIT=40`, `PBKDF2_ITERATIONS=100000`, Discord application/public-key settings, and secret bindings for authentication, Discord, Gemini, Groq, Stripe and setup.
- `EXTERNAL_AI_ENABLED` was not present in the current Worker settings inspection. The code only enables Groq/Gemini routing when this variable equals `1`; therefore do not describe external AI as currently enabled based only on the presence of provider secrets. Cloudflare Workers AI remains bound.
- `STRIPE_PUBLISHABLE_KEY` is absent. Embedded checkout returns a not-ready response until a genuine matching publishable key is configured.
- Secret values were not read or disclosed.

## Stripe and checkout

- The live Stripe account and webhook destination were previously inspected read-only. The webhook destination is configured for the event types handled by the Worker.
- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` exist as secret bindings. Their values cannot be read back here, so this check cannot prove they match the intended live account and endpoint.
- Embedded Checkout uses server-side service codes and prices from `packages/shared/pricing.js`; browser-supplied prices are not trusted. Website Care is a separate subscription. Qualifying one-off projects collect the configured deposit.
- Verified Checkout Session webhooks mark matching checkout orders paid. The code handles delayed payment success/failure and a fast webhook arriving before the session ID is persisted. A late failure does not downgrade an already-paid order.
- The webhook inbox stores supported event IDs and summary metadata idempotently. Do not treat an inbox record alone as proof that an invoice has been reconciled.
- The genuine `STRIPE_PUBLISHABLE_KEY` is still a launch blocker for embedded checkout. Do not invent it.
- No checkout, payment, subscription, refund, dispute, or webhook delivery was initiated during these checks.

## CI and tests

- The repository workflow `.github/workflows/test.yml` runs `npm test` and `npm run build` on Windows and Ubuntu with Node 22.
- The GitHub connector returned no workflow runs and no combined status checks for the latest documentation merge commit when checked. The PR #18 and #20 regression tests therefore remain unconfirmed as executed by GitHub Actions.
- Historical verification recorded six end-to-end tests and a Chromium browser run, and GitHub Actions passed for PR #8. Those are historical results, not evidence that the current head has passed.
- PR #18 covers delayed asynchronous payment failure/success ordering. PR #20 adds a regression test for a successful webhook arriving before the Checkout Session ID is saved.
- No local test suite was run in this verification.

## Public launch blockers

- `legalName`, `businessAddress` and `contactEmail` in `site.config.json` are blank. The site build intentionally warns against publishing until trader details are completed. Use an appropriate service address if you do not want your home address public; do not commit private details to the public repository without considering that exposure.
- The public static pages read these details from `site.config.json` at build time. Dashboard settings do not automatically update those built pages.
- The genuine matching Stripe publishable key is missing.
- Verify the live Stripe secret and webhook secret match the intended live account/endpoint before checkout is enabled.
- Review the privacy notice, terms, cancellation process, ICO fee assessment and HMRC obligations for the actual business before taking customers.
- Do not advertise checkout as ready or accept customer payments until the missing configuration and checks are complete.

## Known product limits

- Dashboard lists show the latest 100 rows.
- Website packs currently generate a single page with sections rather than multiple separate pages.
- Automation output is a starter implementation and needs adaptation.
- Quotes and lead scores use simple rules and require human review.
- Invoices are printable HTML (use the browser's print-to-PDF function).
- There is one owner account and no password-reset email flow.
- Windows 11 PowerShell scripts, ZIP packaging, live Discord API, Android/Capacitor build, cron execution, free-plan CPU usage and current browser rendering still need dedicated verification.
