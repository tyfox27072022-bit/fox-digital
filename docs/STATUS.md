# Verification status

Last checked: 15 December 2026, 03:02 UTC.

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
- PR #78 updates the release runbook. It remains an open draft and is documentation only.
- PR #79 started with queue claim-token fencing. Its current follow-up also adds side-effect idempotency, build leases, retry backoff, dependency ordering/cycle handling, and migration `0026_agent_effect_idempotency.sql`. The current head is `9de0ed08b604b4ae42ad043f0c7f23a97f251f0f`; GitHub Actions run `49451273001` passed Ubuntu, Windows, and Chromium browser checks. Cloudflare deployed this exact head to the PR preview at https://e0f118d2-fox-digital.quinnlanfox20.workers.dev. The PR remains a draft and unmerged.
- Production D1 is still at `0024_operational_alerts.sql`. Migrations `0025` and `0026` are pending in this branch only; migration `0026` deliberately does not impose a one-open-quote-per-lead constraint, preserving legitimate quote revisions. No production migration or Worker deployment was performed.
- Preview D1 is stale and not a safe migration target: it has only 10 migration records through `0020_accounting_refund_claims.sql` and lacks the current `agent_work_queue` schema. Preview verification is blocked until that environment is safely rebuilt/rebased without losing its data.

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
- Wrangler deployment dry run passed. PR #79 head `9de0ed08` passed Windows, Ubuntu and Chromium browser CI (run `49451273001`); the Cloudflare PR preview for that head deployed successfully. The quote-revision regression test, deterministic UUID marketing draft IDs, and deterministic marketing asset IDs are included in the branch. PowerShell backup/restore scripts passed validation; isolated restore matched the expected 55 tables, 34 indexes, and migration/data counts.
- Production homepage, dashboard, checkout, and hosting pages returned HTTP 200; health returned 200; unauthenticated owner alerts and Google Search Console API returned 401. D1 reports no migrations to apply.

## Remaining blockers

1. Add Google Cloud OAuth Web Client ID/secret and random `MARKETING_TOKEN_KEY` as Worker secrets; enable Search Console and Analytics Data APIs; then connect and verify the owner account.
2. Obtain Meta/LinkedIn app credentials and permissions/reviews before building and verifying publish adapters. No free API access is assumed for social platforms.
3. Complete Google Business Profile project approval and verify profile eligibility.
4. Complete owner account recovery verification and run Stripe test-mode checkout/webhooks when test-mode access is available.
5. Move the encrypted D1 backup off-device and automate a retention schedule if off-device recovery is required; current local snapshots are manually created and retained.
