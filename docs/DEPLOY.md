# Deploy to Cloudflare (free plan)

One Worker serves everything: public site `/`, owner dashboard `/app/`, API `/api/`.

## Before real customers
Fill in legalName, businessAddress and contactEmail in `site.config.json` (see LEGAL.md). A public repository exposes whatever you commit.

## Option A: GitHub (Cloudflare Workers Builds)
- Build command `npm run build`, deploy command `npx wrangler deploy`, branch `main`.
- `database_id` in wrangler.toml must be your real D1 database ID.
- **Database changes are not applied by this.** After adding a file in apps/api/migrations, run `npx wrangler d1 migrations apply fox-digital --remote` before merging.
- `AUTH_PEPPER` is already provisioned for this deployment. **Do not replace, rotate or delete it**: password verification depends on the original value.
- Add only the missing `SETUP_TOKEN` secret in Cloudflare: Workers & Pages > fox-digital > Settings > Variables and Secrets. Type **Secret**. Generate a unique random value of at least 32 characters; never commit it or share it in chat.
- Windows PowerShell alternative (from the repository folder):
  ```powershell
  $setupToken = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
  npx.cmd wrangler secret put SETUP_TOKEN
  # Paste the value of $setupToken when Wrangler prompts, then keep it private for first sign-in.
  $setupToken
  ```
- The generated value is needed once on `/app/` to create the owner account. Use a private email address and a unique password of at least 12 characters. Do not put either in the repository.
- If Wrangler is not authenticated, run `npx.cmd wrangler login` first and select the Cloudflare account that owns the `fox-digital` Worker.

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
