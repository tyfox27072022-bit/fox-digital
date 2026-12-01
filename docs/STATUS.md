# Verification status

## Verified locally

- Runtime used: Node.js v26.14.0 on Windows 11.
- `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs test/auth.test.mjs test/discord.test.mjs`: 29 passed. External Resend, Stripe, Discord and D1 calls use local mocks.
- `node scripts/build.mjs`: succeeded and created the public site, owner dashboard, and combined Worker assets. It warns that `legalName`, `businessAddress`, and `contactEmail` are blank.
- The account page is generated with `noindex`, excluded from the public sitemap, and uses same-origin API requests and HttpOnly session cookies.
- The deploy helper passes `node --check`; an actual Cloudflare migration or deployment was not performed.
- Paid Discord setup: the slash-command endpoint verifies Discord Ed25519 signatures, issues a one-time key only after delivery and all invoices are paid, stores only an HMAC, emails the buyer, and binds first use to one server. Partial setup can resume on that same server. `test/discord.test.mjs` covers payment gating, replay protection, permissions, partial retry, and the server binding using mocks.

## Not verified in production

- This candidate has not been deployed to Cloudflare. The live Worker remains on its prior release until the owner approves and deploys the reviewed feature branch.
- Resend delivery, Stripe Checkout/Customer Portal, owner and customer login against Cloudflare D1, Cloudflare AI, and Discord have not been exercised with live credentials. No real payment, customer email, or Discord server change was made by these local tests.
- Owner and customer email sign-in still need `OWNER_EMAIL`, `OTP_PEPPER`, `AUTH_PEPPER`, `SETUP_TOKEN`, `RESEND_API_KEY`, and `RESEND_FROM` configured as Worker secrets. Resend needs a verified sending domain. The connected Cloudflare account currently has no DNS zones.- Owner account sign-in uses password plus a one-time code to the configured owner inbox; sessions expire after one hour. Customer accounts use verified email, Secure/HttpOnly cookies, password lockouts, and scoped invoice/subscription routes. Customers can change their password while signed in.
- Customer account password recovery by email and hands-off multi-page client website publishing are not implemented in this version. AI-generated work remains a draft and owner approval gates external actions.
- The public GitHub `site.config.json` keeps trader details blank. Enter those in a private deployment configuration; do not commit the legal name, postal address, or contact email to this public repository. Review privacy and terms before release. Never add credentials to source, ZIPs, GitHub, or `AI-CHAT.txt`.- Search Console verification and sitemap submission remain unverified against the deployed site.

