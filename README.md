# Fox Digital AI

A zero-cost business system for a one-person UK digital services agency: enquiry form, quote, approval, deliverable packs, QA, invoice, client status page and free-channel ad drafts.

**AI writing** uses Cloudflare Workers AI within the free daily allowance (no API key) once deployed. On your computer, or if AI fails or the allowance runs out, rules and templates are used. See [AI](docs/AI.md).

## Try it on your computer (Windows 11 or Linux)

Needs Node.js 22.13 or newer. Local mode itself needs no packages; the Windows setup script also installs Wrangler for later deployment.

Windows (PowerShell):

    powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
    powershell -ExecutionPolicy Bypass -File scripts\dev.ps1

<<<<<<< HEAD
Linux (including Parrot):
=======
Linux:
>>>>>>> 6a1b627eb60ac703542396777be639213fa21831

    npm test
    npm run dev

<<<<<<< HEAD
Open http://localhost:8787/ (public site) and http://localhost:8787/app/ (dashboard). The setup token is printed in the terminal. Local data lives in `.local/`.
=======
Open http://localhost:8787/ (public site) and http://localhost:8787/app/ (dashboard).
>>>>>>> 6a1b627eb60ac703542396777be639213fa21831

## Layout

| Path | What it is |
|---|---|
| packages/shared/pricing.js | The only place prices are defined |
| apps/api | Cloudflare Worker, agents, D1 migrations |
| apps/dashboard | Owner dashboard (installable PWA) |
| apps/site | Public site generator |
| apps/android | Capacitor wrapper config |
| scripts, test, docs | Setup, deploy, tests, guides |

## Guides

- [Deploy to Cloudflare](docs/DEPLOY.md)
- [Daily use](docs/OPERATIONS.md)
- [Discord bot](docs/DISCORD.md)
- [Android / PWA](docs/ANDROID.md)
- [Legal and policies](docs/LEGAL.md)
- [What is and is not verified](docs/STATUS.md)
<<<<<<< HEAD
=======

## Live URLs (after deploy)
- Site: `https://fox-digital-site.pages.dev`
- Dashboard: `https://fox-digital-dashboard.pages.dev`
- API: `https://fox-digital-api.<your-subdomain>.workers.dev`

Custom domains: attach any domain you own in Cloudflare DNS (free). Truly free custom TLDs are rare; use Pages/Workers free hostnames first.
>>>>>>> 6a1b627eb60ac703542396777be639213fa21831
