# Verification status

## Tested (Node 22, Linux)
- 6 end-to-end tests: real Worker code and migrations on Node's SQLite (D1 stand-in), full enquiry-to-payment flow, security checks, emergency stop, query limits, Discord logic against a fake Discord API.
- Browser run (Chromium): enquiry form, status page, owner setup, full cycle, every dashboard section opens, ZIP download, phone width.

## Not tested
- Real Workers AI calls and writing quality (tests use a stand-in).
- Real Cloudflare deployment, Wrangler, D1 remote and cron triggers.
- CPU time against the free 10 ms limit.
- PowerShell scripts on Windows 11, `npm run zip` on Windows.
- Live Discord API.
- Android install and Capacitor build.

## Known limits
- Website packs are a single page. AI drafts the main text when deployed; check it. Contact and legal details may still be placeholders. "Pages" in the brief become sections.
- Automation output is a starter stub to adapt.
- Quotes and lead scores are simple rules: review each one.
- "Orders" are accepted quotes. Invoices are printable HTML (print to PDF).
- Dashboard lists show the latest 100 rows.
- Single owner account; no password reset email (see DEPLOY.md to reset).
- Settings other than the dashboard's (site text, trader details on the public site) come from site.config.json and need a redeploy.
