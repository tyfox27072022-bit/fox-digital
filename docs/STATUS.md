# Verification status

Last checked: 10 December 2026, 03:28 UTC.

## Current deployment and operating policy

- Required public site URL: https://foxdigital.pages.dev. It must remain unchanged.
- Latest verified Cloudflare Pages production deployment: `b2bea599-ddbb-4140-8408-c3b15687b29b`, from main commit `59b84ad9a5cf8ead95b737d6339c94a408c0f2ab`; deployment completed successfully.
- Latest verified API Worker deployment: `accc1c57-ab61-4918-b6a3-64768fd2e9a5`, version `526dcc6f-e427-41bd-85e5-8857c7fed1b4` (version 97), 100% traffic. The deployment record does not expose a source commit SHA, so the exact Worker source-to-deployment association is not independently proven.
- The Pages production Function has a Service binding named `API` pointing to Worker `fox-digital` in its production environment. This binding is deliberately absent from Preview.
- Production D1 migrations `0001_init.sql` through `0021_agent_queue_dependencies.sql` were verified in `d1_migrations` by a read-only query on 10 December.
- Production AI inference remains disabled: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, `EXTERNAL_AI_ENABLED=0`, and the `ai_enabled` setting is `0`.
- Scheduled operations use bounded rules-based tasks and templates. This is not an unrestricted reasoning AI workforce.
- Agents cannot purchase services, make payments, initiate refunds or publish/send external content without the required owner approval. An owner may approve an expense ledger entry for bookkeeping; that review does not make a payment or move money.
- The Worker schedule is `0,3,6,9,12,15,18,21,24,27 */6 * * *`. The durable queue processes one specialist task per invocation, with dependency ordering, leases, retries and emergency-stop handling.

## Verification completed

- GitHub Actions run `48464465108` passed Ubuntu tests/build, Windows tests/build and the Playwright browser workflow for main commit `59b84ad`.
- PR #48 (Pages dashboard sign-in), #49 (agent queue dependencies), #50 (owner-reviewed expense ledger), #51 (deployment/migration documentation) and #53 (hosted customer-site Pages Function) were merged after review; each PR's Ubuntu, Windows and browser jobs passed.
- Cloudflare confirms the Pages production deployment for commit `59b84ad` completed successfully.
- Cloudflare confirms Worker version 97 receives 100% of production traffic.
- The Pages service binding was read back after configuration: `API -> fox-digital (production)`; Preview has no API service binding.
- Production AI-off settings were verified from the active Worker version.
- Production D1 was queried read-only at approximately 03:27 UTC: all 10 durable queue rows were `done`, with 0 queued, 0 running, 0 failed and 0 skipped. Historical `agent_tasks` contained 334 completed tasks and 0 failures. The most recent queue update was `2026-12-10T00:27:20.880Z`; the next six-hour schedule window had not yet run.
- The same read-only check found 20 pending approvals and 20 marketing drafts awaiting owner review. Emergency stop was off.
- No production secrets were read or disclosed.

## Still outstanding

- A full browser-level production check of the public site, dashboard login, enquiry submission, customer status journey and hosted customer URLs has not been completed. Passing local Playwright CI and a successful deployment do not prove every live flow works.
- The hosted customer-site Pages route was merged in PR #53; verify a real active hosted customer URL through `foxdigital.pages.dev/hosted/<slug>/` after deployment.
- Test customer-facing flows in a safe, non-paying environment, including validation, rate limits, authentication and error handling.
- Review Stripe checkout and webhook behaviour in Stripe test mode before inviting customers to pay. No live payment, subscription, refund or dispute test is claimed here.
- Verify backup restoration, owner account recovery, monitoring/alerting and the complete hosting cancellation/grace-period lifecycle.
- Review any proposed AI provider's current pricing, account plan, quota, privacy and data-processing terms before considering activation. The Cloudflare connection currently lacks Billing Read permission, so the account's paid/free plan and billing safeguards could not be verified.

## Known limitations

- Production browser-level verification remains incomplete.
- Deployment success and passing CI do not prove every live customer workflow works.
- The current scheduled engine is rules-based and uses templates while AI is disabled.
- Do not describe Fox Digital as a fully autonomous AI workforce.
- Do not enable spending, purchases, refunds, paid AI or external customer actions without explicit owner approval.
