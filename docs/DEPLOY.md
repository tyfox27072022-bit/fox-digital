# Deploy to Cloudflare (free plan)

One Worker serves everything: public site `/`, owner dashboard `/app/`, API `/api/`.

## Before real customers
Fill in legalName, businessAddress and contactEmail in `site.config.json` (see LEGAL.md). A public repository exposes whatever you commit.

## Option A: GitHub (Cloudflare Workers Builds)
- Build command `npm run build`, deploy command `npx wrangler deploy`, branch `main`.
- `database_id` in wrangler.toml must be your real D1 database ID.
- **Database changes are not applied by this.** After adding a file in apps/api/migrations, run `npx wrangler d1 migrations apply fox-digital --remote` before merging.
- The Stripe live-payments migration and secret setup are documented in [STRIPE-LIVE-SETUP.md](STRIPE-LIVE-SETUP.md). Apply migration `0003_stripe.sql` before deploying the Stripe code. Never commit Stripe secrets.
- Add secrets in Cloudflare: Workers & Pages > fox-digital > Settings > Variables and Secrets. Type **Secret**: `SETUP_TOKEN` (random, 16+ characters) and `AUTH_PEPPER` (a different random value, 32+ characters). Use a password manager to generate them.
- Never change or delete `AUTH_PEPPER` after creating your account: your password would stop working.

## Option B: from your computer
Windows: `powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1`
Linux: `npm install && npm run deploy`

## First sign-in
Open `/app/`, enter the setup token, create the owner account, then AI / settings > Test AI.

## Free plan limits
- 10 ms CPU per request and per cron run; 50 D1 queries per invocation. Tests check queries; check CPU in Workers > Metrics.
- Sign-in shows error 1102: set `PBKDF2_ITERATIONS` to 25000, redeploy and use a long unique passphrase. If you cannot sign in at all, delete the row in `users` and set up again.
- One cron trigger is used. The account allowance is 5, shared with your other Workers.

## Optional
- Cloudflare Access in front of `/app/` limits who can load the dashboard.
- Web Analytics: put the token in `cloudflareAnalyticsToken` and redeploy.
- Backup: `npx wrangler d1 export fox-digital --remote --output backup.sql` (keep it private).
