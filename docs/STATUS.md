# Verification status

Last checked: 15 December 2026, 00:45 UTC.

## Production

- Public site remains https://foxdigital.pages.dev; dashboard remains https://foxdigital.pages.dev/app/.
- PR #66 (Google read-only reporting and daily business snapshots) merged to main: https://github.com/tyfox27072022-bit/fox-digital/pull/66.
- Production Pages deployment `4f1c72a0-1906-45c3-93d7-bbbc619c4d02` completed successfully from main commit `7ab29d2ebbbd964fd886d4ac74fb15aad49a7665`. Worker version `29197a66-7b92-4813-8fc5-d89363330c8f` has 100% traffic.
- D1 migrations through `0023_daily_business_reports.sql` are applied. Existing marketing content (30 rows) was preserved; no nonzero marketing spend rows were found. A D1 Time Travel bookmark was confirmed before migration: `000001d5-00000000-00005142-2dbe05a19813a06685463b4d20ea9727`.
- Production homepage, dashboard shell, deployed feature assets and `/api/health` return HTTP 200. Unauthenticated Google report requests return 401. Owner dashboard shows 0 queued and 0 failed tasks; 8 scheduled specialists are enabled and running.
- AI inference remains off: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and `ai_enabled=0`. No spending, live payments, advertisements or social posts were made.

## Phases

### Marketing

- Existing organic campaigns, approval-gated scheduling, manual post fallback, branded SVGs, zero-spend metrics and weekly reports remain in place.
- Google Search Console and GA4 read-only reporting is implemented with owner authentication, encrypted refresh-token storage, bounded results, successful API verification and audit entries. Google OAuth credentials and `MARKETING_TOKEN_KEY` are not configured, so live account calls remain unverified; API behavior has mocked tests.
- Google Business Profile data access is not implemented. It requires an eligible verified profile and Google's separate project approval.
- No Facebook, Instagram or LinkedIn account is connected and no verified provider publishing adapters exist; external publishing remains owner-approved/manual. Ads and campaign spend remain blocked.

### Business operations

- Existing specialists use the durable D1 task queue with deduplication, dependencies, three bounded attempts and stale-lease recovery.
- Idempotent daily aggregate business reports run after the 06:27 UTC finance slot; exhausted queue tasks surface in the dashboard. No email/SMS destination is configured for failure alerts.
- Agents remain deterministic rules/templates, not fully autonomous reasoning agents. They share the Worker/D1 binding; per-agent Cloudflare permission isolation is not implemented.

### AI, security and reliability

- Free inference options and their terms are reviewed in [AI.md](AI.md). Cloudflare account billing behavior cannot be verified with available permissions, and third-party free quotas/customer-data terms need review. Keep inference disabled.
- Authentication, session controls, same-origin POST checks, rate limits, emergency stop, approval gates and queue recovery have regression coverage.
- Cloudflare observability is enabled and GitHub runs a daily public-site health check. A usage-alert setup card is available, but no Cloudflare email alert has been created. Usage alerts are notices, not spending cutoffs.
- A Time Travel bookmark exists; restore has not been rehearsed. There is no production payment/customer lifecycle end-to-end test. Stripe test checkout/webhooks remain unverified because test-mode account access is unavailable.

## Verification

- `npm test`: 76 passed. `npm run build`: passed. `npm audit --audit-level=high`: zero vulnerabilities.
- Wrangler dry run and syntax checks passed. GitHub Windows, Ubuntu and Chromium browser CI passed. Local browser journey: 0 problems across responsive public pages, enquiry, customer approval, support and owner dashboard.
- Production homepage/dashboard/assets/API health returned HTTP 200; the unauthenticated Google API route correctly returned 401.

## Remaining blockers

1. Add Google Cloud OAuth Web Client ID/secret and random `MARKETING_TOKEN_KEY` as Worker secrets; enable Search Console and Analytics Data APIs; then connect and verify the owner account.
2. Obtain Meta/LinkedIn app credentials and permissions/reviews before building and verifying publish adapters. No free API access is assumed for social platforms.
3. Complete Google Business Profile project approval and verify profile eligibility.
4. Choose a no-cost alert destination if external failure notifications are required; currently the dashboard warning and GitHub health check are available.
5. Rehearse D1 restore on a non-production copy, verify owner account recovery, and run Stripe test-mode checkout/webhooks when test-mode access is available.
