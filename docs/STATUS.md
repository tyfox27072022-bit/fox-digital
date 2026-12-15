# Verification status

Last checked: 15 December 2026, 00:20 UTC.

## Production snapshot

- Public website and dashboard: https://foxdigital.pages.dev and https://foxdigital.pages.dev/app/. The public hostname has not changed.
- Latest verified Cloudflare Pages production deployment before this status-only update: `237587b7-ea05-4c2f-8622-68a42c613219`, from main commit `84ee37bb8656ba3ea11f033318a0019f16526ca1`; Cloudflare reported success.
- Latest verified API Worker deployment: version `5c0e4d8f-547a-4368-91ac-151a75c040f6`, at `https://fox-digital.quinnlanfox20.workers.dev`. The production Pages Service binding points to this Worker.
- Production D1 migrations `0001_init.sql` through `0022_marketing_operations.sql` are recorded; Wrangler reports no pending migrations.
- The marketing dashboard is live. It supports organic campaigns, approved post scheduling, manual publishing tasks, local SVG creatives, owner-entered zero-spend performance figures and weekly reports. There are 28 existing marketing content records; prior items were preserved.
- Platform connections remain unconnected. Google OAuth is prepared but requires owner-supplied Google Cloud OAuth credentials and the `MARKETING_TOKEN_KEY` Worker secret. No social provider has a verified publishing adapter; scheduled posts become manual tasks. Google Ads activation and nonzero spend are blocked.
- Production AI inference remains disabled: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and `ai_enabled=0`. No AI usage was enabled for this work.
- The Worker has Cloudflare AI, Gemini and Groq bindings, but provider gates remain disabled. Secret values were not read or disclosed. Cloudflare billing-read access is unavailable, so the account plan cannot be independently verified; keep AI disabled.
- Emergency stop is off. The owner deferred 2FA for now.
- Agents cannot make purchases, payments, refunds or external publications without the required owner approval. Approving an expense marks a bookkeeping entry as reviewed; it does not move money.

## Agent and queue state

- 8 enabled scheduled specialists: Sales, Runner, Builder, QA, Finance, Support, Marketing and Ads. They remain rules-based specialists, not autonomous reasoning AI agents.
- 2 enabled project-type build gates: Website and Discord. These are not separate scheduled specialists.
- Production queue, order, project and customer counts from the previous verified snapshot remain documented in the deployment history; the marketing migration preserved existing content.
- No production checkout, payment, advertising campaign or AI inference was run for this marketing release. No spend was incurred.

## Work merged and tested

- The public site, checkout, hosting portal and owner dashboard use the supplied business-card branding. The public Pages hostname remains `foxdigital.pages.dev`.
- Marketing operations were added in commit `84ee37bb8656ba3ea11f033318a0019f16526ca1`. They include an organic campaign calendar, approval-gated schedule, safe manual fallback, local branded SVG generation, performance entry constrained to £0, weekly reporting, and a Google OAuth foundation with encrypted refresh-token storage.
- The deployed dashboard was reviewed at `https://foxdigital.pages.dev/app/#marketing`; its 12 platform rows clearly show unconnected state and that automatic publishing is unavailable. The unauthenticated API correctly returns 401.
- `npm test`: 74 tests passed. `npm run build` succeeded. Dashboard JavaScript syntax check succeeded. `npm audit --audit-level=high` reported zero vulnerabilities. `git diff --check` was clean.
- `GET /api/health` returned HTTP 200 with `mode=templates` and `paidAi=false`.
- No live social post, ad, checkout or payment was submitted during this work.

## Still outstanding

- Connect Google using a Google Cloud OAuth Web Client ID and secret, exact callback `https://foxdigital.pages.dev/api/marketing/connections/google/callback`, and a random `MARKETING_TOKEN_KEY` Worker secret. Google API access must then be separately verified. See [MARKETING.md](MARKETING.md).
- Meta, Instagram, TikTok, LinkedIn and other posting adapters require their own developer apps, owner account authorization and platform permissions/reviews. Until implemented and verified, publish scheduled items manually.
- Search Console, Analytics and Business Profile data are not yet pulled from their APIs. Weekly reports use Fox Digital inbound records and manually entered post metrics.
- The marketing specialist still uses deterministic templates because paid and Cloudflare AI are disabled. It does not autonomously publish or run Google Ads.
- Stripe test-mode checkout/webhook delivery has not been exercised; the available Stripe session is live-mode only. Production payment and refund testing remains outstanding.
- Backup restoration, owner account recovery, queue-failure alerts and a real hosted customer-site lifecycle still need verification.

## Known limitations

- This is a deployed organic marketing operations workspace, not a fully connected autonomous social publishing system. There are no platform API credentials or verified publisher adapters in production.
- Google OAuth setup is code-ready but cannot be completed without the owner's Google Cloud credentials and API access. Do not paste secrets into chat.
- A successful build, test suite and deployment do not prove every production customer or payment workflow works. No production customer site or real customer checkout was available to exercise.
- Production payments, refunds, advertising and paid AI were not tested or triggered; money spent for this release: £0.
