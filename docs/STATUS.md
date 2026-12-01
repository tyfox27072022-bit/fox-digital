# Verification status

## Verified locally

- Runtime used: Node.js v26.14.0 on Windows 11.
- `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs test/auth.test.mjs`: 27 passed. This includes owner email-code login, one-hour owner sessions, payment notices, customer email registration, password change, order requests, and cross-customer invoice/subscription isolation. External Resend and Stripe calls use local mocks.
- `node scripts/build.mjs`: succeeded and created the public site, owner dashboard, and combined Worker assets. It warns that `legalName`, `businessAddress`, and `contactEmail` are blank.
- The account page is generated with `noindex`, excluded from the public sitemap, and uses same-origin API requests and HttpOnly session cookies.
- The deploy helper passes `node --check`; an actual Cloudflare migration or deployment was not performed.

## Not verified in production

- This candidate has not been deployed to Cloudflare. The live Worker remains on its prior release until Grok or the owner applies the current feature branch.
- Resend delivery, Stripe Checkout/Customer Portal, owner and customer login against Cloudflare D1, Cloudflare AI, and Discord have not been exercised with live credentials. No real payment or customer email was sent.
- Configure and preserve `OWNER_EMAIL`, `OTP_PEPPER`, `RESEND_API_KEY`, `RESEND_FROM`, `AUTH_PEPPER`, and `SETUP_TOKEN` as Worker secrets before using owner sign-in or customer registration. Use a verified Resend sending domain.
- Owner account sign-in uses password plus a one-time code to the configured owner inbox; sessions expire after one hour. Customer accounts use verified email, Secure/HttpOnly cookies, password lockouts, and scoped invoice/subscription routes. Customers can change their password while signed in.
- Customer account password recovery by email, client Discord slash-command provisioning and paid order keys, and hands-off multi-page client website publishing are not implemented in this version. AI-generated work remains a draft and owner approval gates external actions.
- Do not publish until the real UK trader details are entered in `site.config.json` and the business owner has reviewed privacy and terms for accuracy. Do not add credentials to source, ZIPs, GitHub, or `AI-CHAT.txt`.
- Search Console verification and sitemap submission remain unverified against the deployed site.
