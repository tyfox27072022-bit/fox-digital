# Deploy to Cloudflare (free plan)

## Before you start
1. Create a free Cloudflare account and install Node.js 22.13+.
2. Fill in `site.config.json`: legalName, businessAddress, contactEmail (see LEGAL.md).
3. Optional: stripeLink, cloudflareAnalyticsToken.

## Deploy
Windows: `powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1`
Linux: `npm install && npm run deploy`

The script signs you in, creates the D1 database and two Pages projects, applies migrations, deploys the Worker, creates the `AUTH_PEPPER` and `SETUP_TOKEN` secrets, builds and uploads both sites. It asks you to confirm the Pages addresses: check them in the Cloudflare dashboard.

Then open the dashboard, create your owner account with the setup token, fill in AI / settings and approve the change.

Never change or delete `AUTH_PEPPER` after creating your account: your password would stop working.

## Manual commands
    npx wrangler login
    npx wrangler d1 create fox-digital          # put database_id in wrangler.toml
    npx wrangler d1 migrations apply fox-digital --remote
    npx wrangler deploy
    npx wrangler secret put AUTH_PEPPER
    npx wrangler secret put SETUP_TOKEN
    # set apiUrl in site.config.json and ALLOWED_ORIGINS in wrangler.toml, redeploy, then:
    npm run build
    npx wrangler pages deploy apps/site/dist --project-name fox-digital-site --branch main
    npx wrangler pages deploy apps/dashboard/dist --project-name fox-digital-dashboard --branch main

## Free plan limits
- 10 ms CPU per request and per cron run; 50 D1 queries per invocation. The cycle is split into small steps, and tests check the query count. CPU time can only be measured on Cloudflare: watch Workers > Metrics.
- **Sign-in shows error 1102:** password hashing exceeded the CPU limit. Set `PBKDF2_ITERATIONS` in wrangler.toml to 25000, redeploy, then change your password (existing hashes keep their old count). If you cannot sign in at all: `npx wrangler d1 execute fox-digital --remote --command "DELETE FROM users"` and create the account again. Fewer iterations is weaker, so use a long unique passphrase.
- Five cron triggers are used, which is the whole free allowance.
- R2 is not used.

## Analytics (free)
Cloudflare dashboard > Web Analytics > add your site. Put the token in `cloudflareAnalyticsToken`, then rebuild and redeploy.

## Extra protection (recommended)
Put the dashboard behind Cloudflare Access (free for small teams) so only your email can load it. Add a Cloudflare Turnstile or rate limit rule if the form attracts spam.

## GitHub
Create a **private** repository, then `git init`, `git add .`, `git commit`, `git push`. `.gitignore` excludes local data and secrets. The included workflow runs the tests on Windows and Linux.

## Backups
    npx wrangler d1 export fox-digital --remote --output backup.sql
Keep backups private: they contain client data.
