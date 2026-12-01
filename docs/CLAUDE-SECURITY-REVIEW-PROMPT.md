# Claude review brief â€” Fox Digital release candidate

Review the Grok implementation branch and the current Fox Digital source independently. Focus on exploitability and data separation, not feature claims.

## Review targets

- Owner password + email PIN login: challenge binding, code hashing, expiry, replay, rate limits, lockout, session expiry, cookie flags, CSRF, and account recovery.
- Customer accounts: verified identity, cross-customer IDOR, invoice/order scoping, billing portal ownership, subscription cancellation, and data retention.
- Stripe webhooks: raw-body signature, event freshness, idempotency, amount/currency/status checks, payment mapping, and notification retry/deduplication.
- Discord interactions and keys: Ed25519 signature, one-time paid-order key scope, expiration, replay, guild binding, bot permission scope, interaction deadline, rate limiting, and idempotent provisioning.
- Generated websites: escaping/sanitization, unsafe HTML/JS, generated file path traversal, tenant separation, preview access, approval gate, and deployment secrets.
- Owner dashboard: sensitive information exposure, XSS, token storage, auth bypass, CORS/CSRF, error messages, and audit trail.
- Cloudflare settings: bindings/secrets, D1 migration order/backup, quotas, Workers AI fallback, public routes, security headers, and no unintended paid services.
- Google/Search Console: canonical/sitemap consistency, indexability and `noindex` behavior for app/status routes, and no fabricated local-business data.

Run `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs` and `node scripts/build.mjs`. Do not make live charges, access credentials, change Cloudflare/Stripe/Google resources, deploy or merge. Return findings ranked by severity, the files/lines involved, reproducible evidence, and a short list of issues that still block release. If you make a code fix, use a separate review branch and add a regression test.

