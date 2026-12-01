# Grok implementation brief — Fox Digital customer and owner features

You have the owner's connected GitHub and Cloudflare access. Start from the latest repository state; do not assume this ZIP is newer than GitHub. The source branch in this package is `codex/stripe-live-billing-dec2026`. Keep implementation on a new feature branch and open a pull request. Do not push directly to `main` or deploy an unreviewed merge.

## Business decisions already made

> Update (2026-12-01): this is an earlier implementation brief. Read `GROK-HANDOFF-PROMPT.txt` and `STATUS.md` for the current candidate. Owner email-code login, payment alerts, customer accounts, and order/invoice/subscription views have been implemented locally and tested; review these against the branch before making changes. Remaining requested gaps include Discord paid order keys, customer password recovery, and full client website generation/publishing.

- Fox Digital sells its own UK digital services. Stripe Checkout and Billing are for Fox Digital only; do not enable Stripe Connect.
- Client businesses configure their own Stripe accounts on websites Fox Digital delivers.
- Stripe must stay live-only. Reject test-mode Stripe credentials and do not run test charges in live mode.
- Use Cloudflare Workers AI within its free allowance for safe drafts and the website builder. Keep deterministic templates as fallback; do not claim unlimited or fully autonomous AI.
- Owner approval remains required before sending or publishing marketing, accepting a scope/quote, deploying client work, issuing refunds, or performing other external business actions.
- A Discord setup is a paid deliverable. Do not use Discord for Fox Digital advertising or lead generation.

## Implement on the feature branch

1. **Owner sign-in:** keep username/email plus password and add email one-time PIN verification for every login. Send only to the owner address held in a Cloudflare secret. Require the second factor again at least hourly; expire codes no later than one hour, hash them at rest, make them one-use, rate-limit challenge and verify attempts, and lock out safely. Use Resend only from a verified sender domain. Fail closed when required secrets are missing. Never expose secrets, PINs, passwords, session tokens, or email content in source, browser storage, logs, API responses, GitHub, or `AI-CHAT.txt`.
2. **Session hardening:** prefer Secure, HttpOnly, SameSite cookies with CSRF protection and a maximum one-hour owner session. Do not keep owner bearer tokens in `localStorage`. Preserve account lockout, password hashing, least privilege, audit events, security headers, and safe error messages. Add migration and regression tests.
3. **Customer accounts:** provide customer sign-in and an account page for past orders/invoices, buying additional quoted services, and opening Stripe's hosted Billing Portal to update payment methods and manage eligible subscriptions. Verify customer email before linking data; scope every query by the authenticated customer; never trust a client-supplied customer ID or order ID. Keep subscription actions consistent with the accepted quote and cancellation terms.
4. **Paid order notifications:** after a verified, idempotently processed live Stripe webhook, queue one owner notification and show it in the owner dashboard. Use Resend secrets for email and retry safely without duplicate notifications. Do not email card data or secret values. The notification must identify the paid order/project and amount/currency only.
5. **Discord setup bot:** add a slash command such as `/foxsetup key:<order-key>`. Issue a cryptographically random, one-time key only for a paid Discord setup order. Store only a keyed hash, bind it to that order, expire it, and allow it to set up one authorised guild once. Verify Discord's interaction Ed25519 signature, use the official bot API, keep the bot token as a Cloudflare secret, request only Manage Channels/Manage Roles, respect role hierarchy/rate limits, make provisioning idempotent, and acknowledge Discord interactions within its deadline before running longer work. Never use self-bots or user tokens. Add an owner-only key revoke/list view that never shows full keys after issuance.
6. **Owner dashboard:** make it read as a useful installed app on desktop and mobile. Show actual totals for registered customers, leads, paid orders, subscription state/revenue, and unread payment notices from stored records. Show pending approvals and an emergency stop. Label empty/unconfigured numbers clearly; never fabricate charts or customer activity.
7. **Website generation:** let an owner turn a paid brief into a multi-page/section client preview from the submitted goals, style and page list. Escape all customer content, validate generated files, store output per project, run QA, and require owner review before download/deployment. Keep the delivered site separate from the Fox Digital public site and its secrets.
8. **Google:** keep the SEO metadata, sitemap and robots changes in this package. The URL-prefix property already exists in the signed-in Search Console account, and its public HTML verification value is in `site.config.json`. After legal details and production deploy are verified, confirm the meta tag is live, click Verify, submit the sitemap, and inspect status. Do not promise ranking or invent a business location. Do not advertise via Discord.

## Verification and release gates

- Run `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs` and `node scripts/build.mjs`. Add tests for OTP expiry/replay/lockout, customer isolation, Discord signatures/paid-key scope/replay, payment notification deduplication, and dashboard counts.
- Check the migration against the existing production D1 schema without applying it to production yet. Include the exact migration command and rollback/backup note in the PR.
- Review the public site in a browser at desktop and phone widths; verify `/robots.txt`, `/sitemap.xml`, `/app/` noindex, and the status page's noindex header/meta.
- Report whether Workers AI uses the bound model and daily quota, and keep fallback behavior documented.
- Do not create Stripe credentials, change Stripe account settings, add Cloudflare secrets, grant app permissions, apply a production migration, connect Google accounts, publish, or deploy from this prompt without the owner's explicit action-time authorization. Prepare the exact secret names and deployment steps; never request that the owner paste secret values into chat or GitHub.
- Do not deploy while public legal details are blank. The owner must enter accurate trader details locally or through the appropriate private configuration channel before the production release.

## Report back in `AI-CHAT.txt`

Append a concise dated entry only. Report branch, commit, changed files, test/build results, migrations, required Cloudflare secret *names and presence only*, and which features you actually exercised. Keep all secret values and customer details out of the file. Identify any remaining setup blocked on the owner.
