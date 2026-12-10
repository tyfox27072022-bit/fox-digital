# Fox Digital AI

A zero-cost business system for a one-person UK digital services agency: enquiry form, quote, approval, deliverable packs, QA, invoice, client status page and free-channel ad drafts.

**AI writing is disabled in production by default.** The current production configuration sets the AI daily limit to zero and keeps Cloudflare AI and external/paid providers off. Rules and templates handle operations without model calls. Do not enable a provider or raise a limit without reviewing its billing, quota and data terms and obtaining explicit owner approval. See [AI](docs/AI.md) and [autonomous operations](docs/AUTONOMOUS_OPERATIONS.md).

## Try it on your computer (Windows 11 or Linux)

Needs Node.js 22.13 or newer. Local mode itself needs no packages; the Windows setup script also installs Wrangler for later deployment.

Windows (PowerShell):

    powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
    powershell -ExecutionPolicy Bypass -File scripts\dev.ps1

Linux (including Parrot):

    npm test
    npm run dev

Open http://localhost:8787/ (public site) and http://localhost:8787/app/ (dashboard). The setup token is printed in the terminal. Local data lives in `.local/`.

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
