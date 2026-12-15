# Verification status

Last checked: 15 December 2026, 19:30 UTC.

## Latest verification

- PR #79 latest head `cb838818209a1b3012192b96b6835b04baff7fa8` passed GitHub Actions run `49628734307`: Ubuntu, Windows, and Chromium browser jobs all succeeded. Cloudflare reported a successful PR preview deployment at https://bca25f7f-fox-digital.quinnlanfox20.workers.dev. The PR is open, draft, mergeable, and unmerged.
- PR #78 head `cc55a3747f82890445da9dc3cedb230da279b612` remains green in run `49617466184` across Ubuntu, Windows, and Chromium. It is open, draft, and currently mergeable.
- A fresh code review checked queue claim-token fencing, stale-lease recovery, dependency handling, build lease guards, invoice draft approvals and number uniqueness, marketing/support draft idempotency, and the approvals partial unique index. No confirmed blocker was found in this pass. This is code review, not production verification.
- Production and preview D1 were not modified. No migrations were applied, no production deployment or PR merge occurred, and paid AI, payment, and external publishing remain disabled/gated.


## Production

- Public site remains https://foxdigital.pages.dev; dashboard remains https://foxdigital.pages.dev/app/.
- PR #72 (operational alerts, D1 recovery tooling and tablet layout fix) merged to main after all GitHub tests passed: https://github.com/tyfox27072022-bit/fox-digital/pull/72.
- Production Worker deployed from current main, version `c161f297-4193-4cf7-862e-1b2c0c4f19e2`. Public URL remains https://foxdigital.pages.dev.
- D1 migration `0024_operational_alerts.sql` applied; no migrations remain. Existing production records were preserved. An encrypted local backup and successful isolated restore rehearsal are documented in [DB_RECOVERY.md](DB_RECOVERY.md); backup files are kept under `C:\Users\ty\Documents\FoxDigitalBackups` and are tied to this Windows user/device.
- Production homepage, dashboard shell, checkout page and hosting page return HTTP 200; `/api/health` returns 200. Unauthenticated owner-alert and Google Search Console POST requests return 401 as expected.
- Cloudflare Workers Issues email notification is enabled for the account owner. The existing Workers request usage alert is enabled at 1,600 requests per 7 days. Neither alert blocks traffic or caps spending.
- AI inference remains off: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and `ai_enabled=0`. No spending, live payments, advertisements or social posts were made.

## Current review branches (not live)

- PR #77 changes the public contact email in site configuration. It remains open and has not been merged or deployed.
- PR #78 updates the release runbook. It remains an open draft and is documentation only. Its latest head `cc55a3747f82890445da9dc3cedb230da279b612` passed Ubuntu, Windows, and Chromium CI in run `49617466184`; Cloudflare deployed a preview at https://d945a7fc-fox-digital.quinnlanfox20.workers.dev. The runbook now records that preview has 10 enabled agent definitions and 13 settings keys; 26 other application tables inspected had zero rows. Sensitive setting values were not read. Do not assume preview is empty or overwrite its configuration during recovery.
- PR #79 started with queue claim-token fencing. Its current follow-up also adds side-effect idempotency, build leases, retry backoff, dependency ordering/cycle handling, and migration `0026_agent_effect_idempotency.sql`. The agent-reliability code head `9de0ed08b604b4ae42ad043f0c7f23a97f251f0f` passed Ubuntu, Windows, and Chromium browser checks in run `49451273001`; Cloudflare deployed that exact head to the PR preview at https://e0f118d2-fox-digital.quinnlanfox20.workers.dev. Documentation refresh head `d5292886ab40456e328a9925e2d91427bc7753a7` passed all three CI jobs in run `49455779907`; the latest status refresh at head `352d99c0f774abebceca6bd3a70c2ba517f6c763` also passed Ubuntu, Windows, and Chromium CI in run `49456056393`.  The latest documentation head `f6145e7cf624c1b561f68459755f2d60e266b999` passed Ubuntu, Windows, and Chromium CI in run `49613573846`; Cloudflare deployed its preview at https://957a9ce3-fox-digital.quinnlanfox20.workers.dev. The PR remains a draft and unmerged.
- Production D1 is still at `0024_operational_alerts.sql`. Migrations `0025` and `0026` are pending in this branch only; migration `0026` deliberately does not impose a one-open-quote-per-lead constraint, preserving legitimate quote revisions. No production migration or Worker deployment was performed.
- A read-only Cloudflare API audit confirmed preview D1 (`fox-digital-preview`) has 10 migration records, but its history diverges from production: it records `0018_ai_daily_quota.sql`, `0019_invoice_accounting_refunded.sql`, and `0020_accounting_refund_claims.sql`, whereas production records `0018_tracking_and_support.sql`, `0019_ai_daily_quota.sql`, `0020_agent_work_queue.sql`, `0021_agent_queue_dependencies.sql`, `0022_marketing_operations.sql`, `0023_daily_business_reports.sql`, and `0024_operational_alerts.sql`. Preview also lacks the `agent_work_queue` table and many current production tables. Sampled preview counts for users, customers, leads, projects, quotes, invoices, payments, sessions, approvals, agent_tasks, marketing_content, hosted_sites, and hosting_subscriptions were all zero; this is not a complete inventory of preview data. Do not apply production migrations directly to preview: migration filenames/meaning collide and the schema is not a clean prefix. Preview recovery needs an explicit backup/export, schema/data inventory, a newly isolated target or deliberate reset decision, then a reviewed baseline/import and verification. No preview or production database was modified during this audit.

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
- Cloudflare observability and owner email issue notifications are enabled; GitHub runs a daily public-site health check. The usage alert is enabled as described above. Alerts do not pause service or cap spending. Task failures are visible in the owner dashboard; no separate task-specific email/SMS destination is configured.
- D1 restore was rehearsed against a temporary isolated database, then that database and temporary plaintext exports were removed. Local encrypted snapshots are manual and device-bound; no automatic off-device backup exists.
- No production payment/customer lifecycle end-to-end test was run. Stripe test checkout/webhooks remain unverified because only live-mode Stripe access is available; no live payment was created.

## Verification

- `npm test`: 93 passed on the current review branch. `npm run build`: passed. `npm audit --audit-level=high`: zero vulnerabilities. `git diff --check`: passed.
- Wrangler deployment dry run passed. PR #79 agent code head `9de0ed08` passed Windows, Ubuntu and Chromium browser CI (run `49451273001`); the Cloudflare PR preview for that head deployed successfully. Documentation refresh head `d5292886` also passed Windows, Ubuntu and Chromium CI (run `49455779907`). The quote-revision regression test, deterministic UUID marketing draft IDs, and deterministic marketing asset IDs are included in the branch. PowerShell backup/restore scripts passed validation; isolated restore matched the expected 55 tables, 34 indexes, and migration/data counts.
- Production homepage, dashboard, checkout, and hosting pages returned HTTP 200; health returned 200; unauthenticated owner alerts and Google Search Console API returned 401. D1 reports no migrations to apply.

## Remaining blockers

1. Add Google Cloud OAuth Web Client ID/secret and random `MARKETING_TOKEN_KEY` as Worker secrets; enable Search Console and Analytics Data APIs; then connect and verify the owner account.
2. Obtain Meta/LinkedIn app credentials and permissions/reviews before building and verifying publish adapters. No free API access is assumed for social platforms.
3. Complete Google Business Profile project approval and verify profile eligibility.
4. Complete owner account recovery verification and run Stripe test-mode checkout/webhooks when test-mode access is available.
5. Move the encrypted D1 backup off-device and automate a retention schedule if off-device recovery is required; current local snapshots are manually created and retained.


## Latest verification — 15 December 2026, 19:30 UTC

- PR #79 head `89d1cab6ad9c21b6f2e520b144a67139ce503d3a` passed GitHub Actions run `49625808149`: Ubuntu, Windows, and Chromium browser jobs all completed successfully. The PR remains open, draft, and unmerged.
- The latest code change fixes invoice-number collisions for project IDs sharing the same eight-character prefix by incorporating the full project ID, and adds a regression test verifying both invoices and their approval records.
- Cloudflare's GitHub integration reports that this exact PR head deployed to its isolated preview Worker at `https://1afead91-fox-digital.quinnlanfox20.workers.dev`. This is a preview only; it is not the production Worker or public Pages URL.
- This verifies automated tests and preview deployment, not production data or live customer workflows. Production D1 remains at migration `0024_operational_alerts.sql`; migrations `0025` and `0026` are still pending review-branch changes.
- No PR was merged, no production migration or deployment was performed, no D1 data was changed, and paid AI, payment processing, spending, and external publishing remain disabled or approval-gated. The public Pages URL remains `https://foxdigital.pages.dev`.
