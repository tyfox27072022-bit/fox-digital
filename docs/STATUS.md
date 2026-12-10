# Verification status

Last checked: 10 December 2026, 03:55 UTC.

## Production snapshot

- Public website and dashboard: https://foxdigital.pages.dev and https://foxdigital.pages.dev/app/. The public hostname has not changed.
- Latest verified Cloudflare Pages production deployment: `e7b599ba-0486-49f0-b84b-bb9bf6b9f448`, from main commit `af5db65d5035dedf0fb18987d94e19a5d4d17d5f`; Cloudflare reports deployment success.
- Latest verified API Worker production deployment: `344773e9-2511-4afb-903e-f48b8197908e`, version `3fdd087d-e45b-479f-8c74-646671088dba` (version 106), 100% traffic. The deployment record does not expose the source commit SHA, so the exact Worker source-to-deployment association is not independently proven.
- Pages production Service binding: `API` points to Worker `fox-digital` in its `production` environment. Preview has no API service binding.
- Production D1 migrations `0001_init.sql` through `0021_agent_queue_dependencies.sql` are recorded in `d1_migrations`.
- Production AI inference is disabled: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and the `ai_enabled` setting is `0`. Missing or invalid quota configuration also defaults to zero.
- The default Workers AI model is now the lower-neuron Llama 3.1 8B option. Larger models require an explicit `AI_MODEL` override and cost review. This does not enable inference.
- The Worker has Cloudflare AI, Gemini and Groq bindings, but the provider gates remain disabled. Secret values were not read or disclosed. No AI daily usage rows were present in production D1.
- The Cloudflare connection lacks Billing Read permission, so the account's Workers Free/Paid plan and billing safeguards could not be verified. Cloudflare's 10,000-Neuron daily allocation is not proof that this particular account cannot incur overage charges. Keep inference disabled until the account plan is verified.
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

- PRs #48, #49, #50, #51, #53, #54, #55, #56, #57, #58, #59, #60, #61, #62 and #63 are merged.
- PR #52 was closed as superseded by the dedicated hosted Pages Function in PR #53.
- PR #48 fixes owner sign-in through the Pages proxy; the production-only API Service binding is configured.
- PR #49 prevents one disabled or failed specialist from stopping unrelated queue tasks.
- PR #50/#56 allow owner review of recorded expenses and clarify that this is bookkeeping only, not payment. PR #58 adds browser coverage for recording and approving an expense.
- PR #53/#54/#59 add the hosted Pages route, restrict it to GET/HEAD, sandbox hosted customer pages and generate shared hosted-site URLs on the permanent Pages hostname.
- PR #55 makes AI quota configuration fail closed; PR #63 selects a lower-neuron default model without enabling inference.
- PR #57 makes repeated QA/handover requests idempotent.
- PR #60 clarifies scheduled specialists versus project-type gates in the dashboard.
- PR #61 adds a daily production smoke check for the Pages homepage, API health route and hosted-site forwarding route.
- The merged changes passed their required Ubuntu tests/build, Windows tests/build and Playwright browser checks. The browser workflow exercises owner sign-in, customer journey, expense approval and agent dashboard labels against the local test environment.

## Still outstanding

- The new daily hosted-route smoke check has not yet run; the next scheduled uptime check is at 07:17 UTC.
- A full browser-level production test of owner sign-in, enquiry submission, customer status, finance approval and hosted customer pages has not been completed. Local Playwright tests passing is not the same as a live production browser test.
- There are no active hosted customer sites in production, so a real customer URL cannot yet be tested.
- Stripe test-mode checkout/webhook tests, backup restoration, owner account recovery, queue-failure alerts and the complete hosting cancellation/grace-period lifecycle still need verification.
- The current agents are rules-based specialists and templates, not a fully autonomous reasoning AI workforce. Do not claim otherwise.
- AI activation remains blocked until the Cloudflare account plan and billing controls can be verified. Do not enable paid AI, raise the quota, or incur charges without explicit owner approval.
- Older open PRs #1, #2, #7, #31 and #38 were deliberately left unmerged; they need separate review because they contain stale, incomplete or potentially paid-service changes.

## Known limitations

- Passing CI and successful deployments do not prove every live customer workflow works.
- Production browser-level verification remains incomplete.
- No production payment, refund, purchase or paid AI call has been tested or authorised.
