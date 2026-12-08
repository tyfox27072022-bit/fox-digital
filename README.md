# Fox Digital AI

A zero-cost business system for a one-person UK digital services agency: enquiry form, quote, approval, deliverable packs, QA, invoice, client status page and free-channel ad drafts.

**AI writing** uses Cloudflare Workers AI within the free daily allowance (no API key) once deployed. On your computer, or if AI fails or the allowance runs out, rules and templates are used. See [AI](docs/AI.md).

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

## AI workforce foundation\n\nThe development branch includes a CEO goal queue, specialist workflow delegation, shared agent memory and an encrypted provider-key vault. Provider keys remain disabled and no paid model calls are made. See [autonomy and approval policy](docs/FOX_DIGITAL_AI_AUTONOMY.md) and [verification status](docs/STATUS.md).\n\n## Guides

- [Deploy to Cloudflare](docs/DEPLOY.md)
- [Daily use](docs/OPERATIONS.md)
- [Discord bot](docs/DISCORD.md)
- [Android / PWA](docs/ANDROID.md)
- [Legal and policies](docs/LEGAL.md)
- [What is and is not verified](docs/STATUS.md)
