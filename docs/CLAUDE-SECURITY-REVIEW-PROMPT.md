# Independent Fox Digital security review

Review the latest commit on `codex/stripe-live-billing-dec2026` in `tyfox27072022-bit/fox-digital`. This is a read-only review unless the owner separately requests a fix. Do not assume this ZIP is current; compare it with the branch first.

## Review focus

- Owner password plus email-code login: challenge binding, expiry, replay, rate limits, lockout, session expiry, cookie flags, same-origin/CSRF protection, and recovery limitations.
- Customer accounts: verified identity, cross-customer IDOR, invoice/order scoping, Billing Portal ownership, cancellation and data retention.
- Stripe: raw-body signature, freshness, webhook idempotency, amount/currency/status checks, mapping to invoices, and payment notice retries.
- Discord: Ed25519 validation, payment/delivery gating, HMAC-only key storage, expiry, replay, guild binding, partial retries, interaction response timing, least-privilege permissions, rate limits, and idempotent creation.
- Dashboard and generated websites: XSS, sensitive data, auth bypass, CORS/CSRF, safe errors, path traversal, preview isolation, and approval gates.
- Cloudflare: Worker bindings and secrets, D1 migration order/backup, quotas, AI fallback, route exposure and security headers.
- Search indexing: canonical/sitemap consistency, robots policy, and noindex on private pages.

## Verification

Run `node --test test/flow.test.mjs test/stripe.test.mjs test/site-seo.test.mjs test/auth.test.mjs test/discord.test.mjs` and `node scripts/build.mjs`. These use local mocks and do not verify live services. Do not create charges, send real email, expose secret values, apply production migrations, deploy or merge.

Report actionable findings by severity with file/line references, reproducible evidence and release blockers. Distinguish confirmed vulnerabilities from questions that require live configuration. Do not edit the branch as part of the review.

