# Deploy to Cloudflare (free tier)

## Prerequisites
- Node 22.13+
- Cloudflare account (free)
- `npx wrangler login`

## Steps
1. Create D1: `npx wrangler d1 create fox-digital` — put `database_id` in `wrangler.toml`
2. Migrate: `npx wrangler d1 migrations apply fox-digital --remote`
3. Secrets: `npx wrangler secret put AUTH_PEPPER` and `SETUP_TOKEN`
4. Deploy API: `npx wrangler deploy`
5. Build: `npm run build`
6. Pages site: `npx wrangler pages deploy apps/site/dist --project-name fox-digital-site --branch main`
7. Pages dashboard: `npx wrangler pages deploy apps/dashboard/dist --project-name fox-digital-dashboard --branch main`
8. Set `apiUrl` in `site.config.json` to your Worker URL, rebuild site, redeploy Pages
9. Set `ALLOWED_ORIGINS` in wrangler.toml to your two Pages URLs, redeploy Worker

## Free hostnames
- API: `*.workers.dev`
- Site/dashboard: `*.pages.dev`

## Custom domain (not free TLD)
Cloudflare does not give a free custom domain like `.com`. Attach a domain you buy (often a few pounds/year) in Cloudflare DNS → Pages custom domain. Free option for testing: stay on `pages.dev`.

## Analytics
Cloudflare Web Analytics (free) → token in `site.config.json` → rebuild.
