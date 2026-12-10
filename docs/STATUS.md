# Verification status

Last checked: 10 December 2026, 03:50 UTC.

## Production snapshot

- Public website and dashboard: https://foxdigital.pages.dev and https://foxdigital.pages.dev/app/. The public hostname has not changed.
- Latest successful Pages production deployment verified before this status update: `01ca4d84-8ac9-432c-b31d-af2dda59c026`, commit `d86b285d9e5a0c93520f35af2d445e283adb8198`. Main has since advanced to `ae325e9c7c1046314438f26079394f139cf0a996`; the Pages deployment for `8b94899` was building and the `ae325e9` deployment was queued at the time of this check. Do not assume those newer Pages commits are live until Cloudflare reports success.
- API Worker production deployment: `1b369971-e188-474b-b246-4145b74f6e6e`, version `33c57959-2ec7-49da-a236-e7b83b2919dd` (version 104), 100% traffic. The Cloudflare deployment record does not expose the source commit SHA, so the exact Worker source-to-deployment association is not independently proven.
- Pages production Service binding: `API` points to Worker `fox-digital` in its `production` environment. Preview has no API service binding.
- Production D1 migrations `0001_init.sql` through `0021_agent_queue_dependencies.sql` are recorded in `d1_migrations`.
- Production AI inference is disabled: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and the `ai_enabled` setting is `0`. The application now also defaults a missing or invalid AI quota to zero.
- No AI daily usage rows were present in production D1.
- The Cloudflare account connection lacks Billing Read permission, so the account's Workers Free/Paid plan and billing safeguards could not be verified. Keep inference disabled until that is checked. Cloudflare's published 10,000-Neuron daily allocation is not proof that this particular account cannot incur overage charges.
- Emergency stop is off. The owner deferred 2FA for now.
- Agents cannot make purchases, payments, refunds or external publications without the required owner approval. Approving an expense marks a bookkeeping entry as reviewed; it does not move money.

## Agent and queue state

- 8 enabled scheduled specialists: Sales, Runner, Builder, QA, Finance, Support, Marketing and Ads.
- 2 enabled project-type build gates: Website and Discord. These are not separate scheduled specialists.
- Read-only production D1 snapshot at approximately 03:48 UTC: 10 durable queue rows `done`, 0 queued, 0 running, 0 failed. Historical `agent_tasks`: 334 done, 0 failed.
- Most recent queue update: `2026-12-10T00:27:20.880Z`. The next six-hour schedule window had not yet run at the time of this check.
- 20 pending approvals, 20 marketing drafts awaiting review and 8 approved marketing items.
- No active hosted customer sites are currently recorded in production D1.

## Work merged and tested

- PRs #48, #49, #50, #51, #53, #54, #55, #56, #57, #58, #59, #60 and #61 are merged.
- PR #52 was closed as superseded by the dedicated hosted Pages Function in PR #53.
- PR #48 fixes owner sign-in through the Pages proxy; the production-only API Service binding is configured.
- PR #49 prevents one disabled or failed specialist from stopping unrelated queue tasks.
- PR #50/#56 allow owner review of recorded expenses and clarify that this is bookkeeping only, not payment.
- PR #53/#54/#59 add the hosted Pages route, restrict it to GET/HEAD, and generate shared hosted-site URLs on the permanent Pages hostname.
- PR #55 makes AI quota configuration fail closed; PR #57 makes repeated QA/handover requests idempotent.
- PR #58 adds browser coverage for expense recording and approval. PR #60 clarifies scheduled specialists versus project-type gates in the dashboard.
- PR #61 adds a daily production smoke check for the Pages homepage, API health route and hosted-site forwarding route.
- PR #60 and PR #61 each passed Ubuntu tests/build, Windows tests/build and the Playwright browser workflow. Earlier merged PRs also passed their required checks.

## Still outstanding

- The latest Pages production deployment for main commit `ae325e9` was queued at the time of this check. Wait for Cloudflare success before treating the latest dashboard and uptime-workflow changes as published.
- The new daily hosted-route smoke check has not yet run; the next scheduled uptime check is at 07:17 UTC.
- A full browser-level production test of owner sign-in, enquiry submission, customer status, finance approval and hosted customer pages has not been completed. Local Playwright tests passing is not the same as a live production browser test.
- There are no active hosted customer sites in production, so a real customer URL cannot yet be tested.
- Stripe test-mode checkout/webhook tests, backup restoration, owner account recovery, queue-failure alerts and the complete hosting cancellation/grace-period lifecycle still need verification.
- The current agents are rules-based specialists and templates, not a fully autonomous reasoning AI workforce. Do not claim otherwise.
- AI activation remains blocked until the Cloudflare account plan and billing controls can be verified. Do not enable paid AI, raise the quota, or incur charges without explicit owner approval.

## Known limitations

- Passing CI and successful deployments do not prove every live customer workflow works.
- Production browser-level verification remains incomplete.
- No production payment, refund, purchase or paid AI call has been tested or authorised.
