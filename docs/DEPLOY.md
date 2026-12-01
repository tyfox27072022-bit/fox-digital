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

## Optional external free-tier AI providers

Cloudflare Workers AI remains available as the final fallback. Gemini and Groq are optional and are **disabled unless explicitly enabled**.

1. Create your own API keys in the official provider consoles. Keep both accounts on a free tier and do not enable billing.
2. From PowerShell in the repository folder, add each key as a Worker secret (paste the key only into the Wrangler prompt; never into chat or Git):
   `npx.cmd wrangler secret put GROQ_API_KEY --name fox-digital`
   `npx.cmd wrangler secret put GEMINI_API_KEY --name fox-digital`
3. Enable the external-provider router by adding the Worker variable `EXTERNAL_AI_ENABLED=1` in Cloudflare Workers & Pages > fox-digital > Settings > Variables and Secrets, then deploy.
4. Optional model overrides: `GROQ_MODEL` (default `llama-3.3-70b-versatile`) and `GEMINI_MODEL` (default `gemini-2.5-flash`).

Provider order is Groq, Gemini, then Cloudflare Workers AI. Failed providers are recorded in Activity logs and the next provider is tried. The dashboard lists configured/enabled providers and the Test AI action displays the provider, model and response.

**Free-tier warning:** the app never intentionally selects a paid product or sends requests when external AI is disabled. However, API providers control account billing and free-tier eligibility; software cannot guarantee that an account with billing enabled will not incur charges. Keep billing disabled and check each provider's current quota and terms. Never paste API keys into GitHub source files or ChatGPT.
