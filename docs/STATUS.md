# Verification status

## Verified in the live environment (1 December 2026)
- Fox Digital Worker is deployed at the configured `workers.dev` address and the owner dashboard is accessible.
- External AI routing is enabled. Cloudflare D1 audit records show successful live responses from Groq using `openai/gpt-oss-120b`. Gemini is configured as a fallback but has not yet been independently forced and verified.
- Read-only inspection of the connected Stripe account confirmed all 10 configured live payment links are active, in GBP, and match the fixed prices in `packages/shared/pricing.js`.
- The Website Care link is a £20 monthly subscription. Business Website (£125) and Website Refresh (£87.50) links are 50% deposits. The other service links collect the configured full amount.
- These checks did not create a payment, subscription, refund, or other Stripe transaction.

## Tested (Node 22, Linux)
- 6 end-to-end tests: real Worker code and migrations on Node's SQLite (D1 stand-in), full enquiry-to-payment flow, security checks, emergency stop, query limits, Discord logic against a fake Discord API.
- Browser run (Chromium): enquiry form, status page, owner setup, full cycle, every dashboard section opens, ZIP download, phone width.
- GitHub Actions CI for PR #8 passed on Ubuntu and Windows.

## Not tested
- Gemini fallback response in a live request.
- Real Stripe webhook delivery or automatic payment reconciliation.
- Live embedded checkout has not been tested and should not yet be advertised as ready for customer payments.
- The Worker script currently has no static asset binding; public site and dashboard files still need to be deployed with the Worker build.
- Real Cloudflare D1 remote migrations and cron execution after deployment.
- CPU time against the free 10 ms limit.
- PowerShell scripts and ZIP packaging on Windows 11.
- Live Discord API.
- Android install and Capacitor build.

## Known limits
- Website packs are a single page. AI drafts the main text when deployed; check it. Contact and legal details may still be placeholders. "Pages" in the brief become sections.
- Automation output is a starter stub to adapt.
- Quotes and lead scores are simple rules: review each one.
- "Orders" are accepted quotes. Invoices are printable HTML (print to PDF).
- The new embedded checkout creates individual checkout orders and its webhook marks an order paid after verified session completion. Existing invoice reconciliation remains a separate workflow.
- Dashboard lists show the latest 100 rows.
- Single owner account; no password reset email (see DEPLOY.md to reset).
- Public trader details in `site.config.json` are blank. Do not launch the public trading site until the legal name, appropriate UK business address and contact email are completed and the privacy/terms text has been checked.
- Settings other than the dashboard's (site text, trader details on the public site) come from `site.config.json` and need a redeploy.
