# Deploy to Cloudflare (free plan)

One Worker serves everything: public site `/`, owner dashboard `/app/`, API `/api/`.

## Before real customers
Fill in legalName, businessAddress and contactEmail in `site.config.json` (see LEGAL.md). A public repository exposes whatever you commit.

## Option A: GitHub (Cloudflare Workers Builds)
- Build command `npm run build`, deploy command `npx wrangler deploy`, branch `main`.
- `database_id` in wrangler.toml must be your real D1 database ID.
- **Database changes are not applied by a GitHub build.** Before deploying code with new migrations, run `npx wrangler d1 migrations apply fox-digital --remote` and confirm the intended production database. This release requires migrations `0004_auth_security.sql` through `0007_discord_order_keys.sql` in addition to earlier migrations.
- The Stripe live-payments migration and setup are documented in [STRIPE-LIVE-SETUP.md](STRIPE-LIVE-SETUP.md). Never commit Stripe secrets.
- Owner email sign-in and customer registration both require the Cloudflare Worker secrets `OWNER_EMAIL`, `OTP_PEPPER`, `RESEND_API_KEY`, and `RESEND_FROM`. Use the confirmed owner inbox, a Resend key, and a sender address on a domain verified in Resend. The local deploy helper generates `OTP_PEPPER` if missing and securely prompts for the other three.
- Keep `SETUP_TOKEN` and `AUTH_PEPPER` as separate random secrets. The local deploy helper creates missing values. `SETUP_TOKEN` is shown once after setup; save it privately. Never change or delete `AUTH_PEPPER` after creating the owner account: password sign-in would stop working.
- `OTP_PEPPER` must remain stable once accounts and sign-in challenges exist. Do not rotate it casually; doing so invalidates outstanding codes and rate-limit hashes.
- Paid Discord self-service also needs `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, and `DISCORD_BOT_TOKEN` configured as Worker secrets, plus the Interactions Endpoint URL set to `https://fox-digital.quinnlanfox20.workers.dev/api/discord/interactions`. Follow [DISCORD.md](DISCORD.md); do not use the live bot until migration 0007 has been applied and a server you own has been used for an end-to-end check.

## Option B: from your computer
Windows: `powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1`
Linux: `npm install && npm run deploy`

## First sign-in
Open `/app/`, enter the setup token, create the owner account using the configured inbox, then enter the email code. The owner must repeat password plus email verification each time the one-hour session expires. Customers register at `/account.html`, verify their email, then use that page to follow work, pay invoices and manage eligible subscriptions. Try AI from AI / settings only after deployment.

## Free plan limits
- 10 ms CPU per request and per cron run; 50 D1 queries per invocation. Tests check queries; check CPU in Workers > Metrics.
- Sign-in shows error 1102: set `PBKDF2_ITERATIONS` to 25000, redeploy and use a long unique passphrase. If you cannot sign in at all, delete the row in `users` and set up again.
- One cron trigger is used. The account allowance is 5, shared with your other Workers.

## Optional
- Cloudflare Access in front of `/app/` limits who can load the dashboard.
- Web Analytics: put the token in `cloudflareAnalyticsToken` and redeploy.
- Backup: `npx wrangler d1 export fox-digital --remote --output backup.sql` (keep it private).

