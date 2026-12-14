# Verification status

Last checked: 14 December 2026, 23:40 UTC.

## Production snapshot

- Public website and dashboard: https://foxdigital.pages.dev and https://foxdigital.pages.dev/app/. The public hostname has not changed.
- Latest verified Cloudflare Pages production deployment: `35516b40-59af-4e5a-8d12-4f7f6b4a24d5`, from main commit `6afba09b0551ef8b17d81d718d1f24cdcf892756`; Cloudflare reports deployment success. The production hostname remains `foxdigital.pages.dev`.
- Latest verified API Worker deployment: `8986095a-c3ab-4808-8b28-f931e0d6edca`, version `66f44eb0-a70e-4d05-9d37-bb7fe27043b6`, 100% traffic. The deployment record does not expose the source commit SHA, so the exact Worker source-to-deployment association is not independently proven.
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
- Read-only production D1 snapshot at 23:16 UTC: 181 durable queue rows `done`, with no queued, running or failed rows. `agent_tasks`: 505 `done`, with no other statuses.
- Most recent queue update: `2026-12-14T18:24:21.099Z`.
- 20 pending approvals, 20 marketing drafts awaiting review and 8 approved marketing items.
- No checkout orders, projects or hosted customer sites are currently recorded in production D1. All 21 migrations are applied.

## Work merged and tested

- The public site, checkout, hosting portal and owner dashboard now use the supplied business-card branding: outlined fox mark, silver/lime wordmark, charcoal surfaces and lime accents. Public contact email and phone match the supplied card. The public Pages hostname remains `foxdigital.pages.dev`.
- Final local review on 14 December confirmed the redesigned homepage, checkout and hosting page render at the narrow mobile viewport. `npm run build`, all 69 tests and `npm audit --audit-level=high` passed; no dependency vulnerabilities were reported.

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

- The latest daily production smoke run (#5, 13 December 2026 at 22:52 UTC) succeeded. Manual checks on 14 December confirmed HTTP 200 for the public pages, dashboard shell and API health route; the health response reports `mode=templates` and `paidAi=false`. The unknown hosted-site route returned the expected HTTP 404 because no customer site exists.
- The live public pages were reviewed in a browser. A full production browser test of owner sign-in, enquiry submission, customer status, finance approval and a real hosted customer site remains incomplete. No production enquiry or payment was submitted during this review.
- Stripe test-mode checkout and webhook delivery have not been tested. The connected Stripe session exposes the Fox Digital account only in live mode, and a test-mode account context is not currently available. The production Stripe secret remains private and was not used. Do not test with a live payment method.
- Backup restoration, owner account recovery and queue-failure alerts still need verification. The hosting cancellation and grace-period logic is covered by local automated tests, but no real subscription lifecycle has been exercised. There are no production customer sites to test.
- The current agents are rules-based specialists and templates, not a fully autonomous reasoning AI workforce. Do not claim otherwise.
- AI activation remains blocked until the Cloudflare account plan and billing controls can be verified. Do not enable paid AI, raise the quota, or incur charges without explicit owner approval.
- Older open PRs #1, #2, #7, #31 and #38 were deliberately left unmerged; they need separate review because they contain stale, incomplete or potentially paid-service changes.

## Known limitations

- A clean dependency install (`npm ci`), all 69 automated tests, and the production build passed locally on 14 December 2026. `npm audit --audit-level=high` reported no vulnerabilities.
- Passing CI and successful deployments do not prove every live customer workflow works. The local browser enquiry path succeeded and showed a private status link; local checkout correctly displayed the invoice fallback when no Stripe credentials were configured.
- Production payment, refund, purchase and paid AI calls have not been tested or authorised.
