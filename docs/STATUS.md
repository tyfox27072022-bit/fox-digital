# Verification status

## Verified locally on Windows

- Runtime: Node.js v26.14.0.
- `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs`: 18 passed. The Stripe, AI and Discord tests use mocks/local D1; they do not transact with those services.
- `node scripts/build.mjs`: completed and produced the public site, owner dashboard, and combined Worker assets. It warned that `legalName`, `businessAddress`, and `contactEmail` are blank.
- SEO checks verify canonical URLs, Organization JSON-LD, sitemap/robots output, private-page noindex headers, and security headers.

## Production checks and limits

- Cloudflare Worker `fox-digital` exists at `https://fox-digital.quinnlanfox20.workers.dev/`. Its currently deployed version predates these SEO changes; this candidate has not been deployed.
- The Worker has a D1 binding and Workers AI binding. A direct Workers AI model call previously returned a structured response, but the complete signed-in customer workflow and website-building experience have not been verified live.
- No live Stripe object or payment was created. Cloudflare Worker settings showed no runtime secrets, so live Stripe Checkout, billing, Discord, and email sending are not configured there.
- The project currently has a single owner account with password sign-in. Email OTP and customer registration/accounts are not implemented.
- Stripe customer self-service is through a private project-status link and Stripe Billing Portal, not a Fox Digital customer account.
- Discord setup uses an owner-authorized API flow with the official bot API. A client slash command, paid order key, and self-service guild provisioning are not implemented.
- Resend owner alerts and full multi-page AI-generated client website deployment are not configured. The Search Console URL-prefix property exists and its verification value is in the build config, but verification and sitemap submission are pending deployment.
- AI writing is quota-limited Cloudflare Workers AI with a template fallback. Outputs are drafts; owner approval gates external actions.
- Do not publish a new production release until accurate legal trader details are provided. Do not add credentials to source code, GitHub, a ZIP, or this status file.
