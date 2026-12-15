# Verification status

Last checked: 15 December 2026, 00:39 UTC.

## Production

- Public website and dashboard stay at https://foxdigital.pages.dev and https://foxdigital.pages.dev/app/.
- Latest production Pages build known before this change: deployment `237587b7-ea05-4c2f-8622-68a42c613219`, main commit `84ee37bb8656ba3ea11f033318a0019f16526ca1`.
- Latest API Worker known before this change: version `5c0e4d8f-547a-4368-91ac-151a75c040f6`.
- D1 migrations through `0022_marketing_operations.sql` are applied. Migration `0023_daily_business_reports.sql` is additive and still pending production deployment. A Cloudflare D1 Time Travel bookmark was confirmed before release: `000001d5-00000000-00005142-2dbe05a19813a06685463b4d20ea9727`.
- The pending change is in [PR #66](https://github.com/tyfox27072022-bit/fox-digital/pull/66), branch `codex/google-readonly-daily-ops`; it has not been merged or deployed yet.
- AI inference remains off: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and setting `ai_enabled=0`. No spend, live payments, ads or social posts were made.

## Phases

### Marketing

- Existing organic campaigns, approval-gated scheduling, manual post fallback, branded SVGs, zero-spend metrics and weekly reports remain in place.
- PR #66 adds owner-only, read-only Search Console and GA4 reports with encrypted refresh-token storage, in-memory access tokens, bounded result limits, successful API verification and audit entries.
- Google OAuth credentials and the `MARKETING_TOKEN_KEY` are not configured. Search Console/Analytics calls have been tested with mocked Google responses but not with the owner's accounts. Google Business Profile access requires a verified active profile and Google's separate project approval; its data API is not implemented.
- No Facebook, Instagram, LinkedIn or other social account is connected. There are no verified provider publishing adapters; scheduled posts stay manual. Ads and campaign spend remain blocked.

### Business operations

- Existing specialists use the durable D1 queue with deduplication, dependency links, three bounded attempts, stale-lease recovery and emergency-stop checks.
- PR #66 adds idempotent daily aggregate business reports after the 06:27 UTC finance slot and a persistent dashboard warning for exhausted queue tasks. No email/SMS destination is configured for agent failures.
- Agents remain deterministic rules and templates, not a fully autonomous reasoning workforce. They run inside the same Worker and share its D1 binding; isolation by individual Cloudflare permission sets is not implemented.

### AI, security and reliability

- Free service options and terms are reviewed in [AI.md](AI.md). Workers AI account billing behavior cannot be verified with available Cloudflare permissions; free external providers have quota and customer-data tradeoffs. Keep all inference disabled.
- Owner authentication, session controls, same-origin POST checks, rate limits, emergency-stop behavior, approval gates and queue recovery have existing regression tests. The new Google data endpoints use authenticated POST requests and never write outbound content.
- Cloudflare Workers observability is enabled and GitHub has a daily public-site health workflow. Exhausted queue tasks surface in the owner dashboard. A Worker usage alert setup card is available; no Cloudflare email alert has been created.
- A Time Travel bookmark exists, but restoration has not been rehearsed. No production payment or hosted customer lifecycle is available for end-to-end testing. Stripe test checkout/webhook remains unverified because only a live-mode account context is available.

## Verification

- `npm test`: 76 passed.
- `npm run build`: passed.
- `npm audit --audit-level=high`: zero vulnerabilities.
- Wrangler deployment dry run and JavaScript syntax checks: passed.
- GitHub PR #66 Windows and Ubuntu test/build jobs passed. Chromium browser CI is running. The local Chromium customer journey passed with `0 problem(s)` across responsive public pages, enquiry submission, customer approval, support message and owner dashboard.
- Production homepage and API health previously returned HTTP 200. Do not treat that as a production check of the pending change.

## Remaining blockers

1. Configure Google Cloud OAuth Web Client ID and secret plus a random `MARKETING_TOKEN_KEY` as Worker secrets; enable Search Console and Analytics Data APIs, then connect and verify the owner's account.
2. Obtain Meta/LinkedIn app credentials and required owner account permissions/reviews before building and verifying publish adapters. TikTok, X and other providers also require their own app access; no free API access is assumed.
3. Complete Google Business Profile API project approval and verify the business profile eligibility.
4. Configure an approved no-cost notification destination if email alerts for task failures are required. The dashboard warning and GitHub uptime workflow are available; no external notification is sent by the agents.
5. Rehearse D1 restore on a non-production copy, complete owner account recovery checks, and run Stripe test-mode checkout/webhooks when a test-mode account is available.
