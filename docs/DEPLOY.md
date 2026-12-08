# Deploy to Cloudflare (free plan)

One Worker serves everything: public site `/`, owner dashboard `/app/`, API `/api/`.

## Before real customers
Fill in legalName, businessAddress and contactEmail in `site.config.json` (see LEGAL.md). A public repository exposes whatever you commit.

## Option A: GitHub (Cloudflare Workers Builds)
- Build command `npm run build`, deploy command `npx wrangler deploy`, branch `main`.
- `database_id` in wrangler.toml must be your real D1 database ID.
- **Database changes are not applied by this.** After adding a file in apps/api/migrations, run `npx wrangler d1 migrations apply fox-digital --remote` before merging.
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

## CEO workforce and encrypted provider keys (development branch)

The AI workforce page adds goal submission, a task queue and provider-key management. Before saving any provider key, configure a Worker secret named `AI_KEY_ENCRYPTION_KEY` with a random value of at least 32 characters. Keep the secret in Cloudflare Worker Secrets; never put it in GitHub or the browser.

New provider keys are AES-GCM encrypted in D1 and remain disabled. The current implementation deliberately does not make requests to those providers. Do not enable provider calls until model pricing, per-request budget enforcement and a specific owner approval workflow are implemented and tested. Saving a key is not permission to spend money.

The new D1 migrations `0003_orchestration.sql` and `0004_provider_vault.sql` must be reviewed and applied to the correct development database before deploying this branch. They have not been applied remotely by this work.

### AI billing safety

Cloudflare Workers AI can incur charges depending on account plan and usage. AI inference is fail-closed unless the Worker variable `AI_BILLING_MODE=free` is explicitly set. Do not set it unless you have verified that this workload is restricted to a no-charge free allowance. If unsure, leave it unset; template-based workflows continue to work. Provider API keys remain disabled and are not used.
