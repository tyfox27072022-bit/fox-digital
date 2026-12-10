# Verification status

Last checked: 10 December 2026.

## Current deployment and operating policy

- Required public site URL: https://foxdigital.pages.dev (must remain unchanged).
- Latest recorded Pages deployment: `7295de40-8df8-4fbf-af3a-10b693f32de7`, built from commit `7ff13f9`.
- Latest recorded Worker deployment: version `97bbcef6-f4e3-4c93-93a9-508b502eefe8`, deployment `98cc2842-bec0-4945-be1a-5fe02d81d8d9`, version 89, 100% traffic.
- Production AI configuration is disabled: `AI_DAILY_LIMIT=0`, `ALLOW_CLOUDFLARE_AI=0`, `ALLOW_PAID_AI=0`, and `EXTERNAL_AI_ENABLED=0`.
- Scheduled operations use bounded rules-based tasks and templates. This is not an unrestricted reasoning AI workforce.
- No agent purchases, expenses, payments, refunds, or other spending are authorised. Customer-facing messages, publishing, invoice issuance, and deployment handovers remain approval-gated.
- The Worker schedule is `0,3,6,9,12,15,18,21,24,27 */6 * * *`. The durable queue processes one specialist task per invocation, with dependency ordering, leases, retries, and emergency-stop handling.
- Production D1 migrations 0020 (durable agent queue) and 0021 (queue dependencies) were applied and verified.
- Invoice issuance was changed to a safe no-op in the scheduled path; issuing an invoice requires the explicit owner approval action.

## Verification completed

- GitHub Actions run `48435149551` passed Ubuntu, Windows, and browser checks for the queue dependency/scheduling changes.
- GitHub Actions run `48435930875` passed for the invoice approval-gate change.
- The Worker deployment and 100% traffic allocation were confirmed through Cloudflare.
- Production AI-off settings and the scheduled cron configuration were checked.
- The queue was queried read-only; work was present in queued and completed states. Queue activity alone does not prove every customer journey works.
- No production secrets were read or disclosed.

## Still outstanding

- A full browser-level production check of the public site, mobile layout, dashboard login, enquiry submission, and customer journey has **not** been completed. The available direct-fetch verification path could not independently load the public Pages URL.
- Test the customer-facing flows in a safe, non-paying environment, including validation, rate limits, authentication, and error handling.
- Review Stripe checkout and webhook behaviour in Stripe test mode before inviting customers to pay. No live payment, subscription, refund, or dispute test is claimed here.
- Review legal/privacy notices, UK business and data-protection obligations, and customer support/cancellation processes.
- Verify backup restoration, owner account recovery, and monitoring/alerting.
- Review any proposed AI provider's current pricing, quota, privacy and data-processing terms before considering activation.

## Known limitations

- Production browser-level verification remains incomplete.
- Deployment success and passing CI do not prove that every live customer workflow works.
- The current scheduled engine is rules-based and uses templates while AI is disabled.
- Do not describe Fox Digital as a fully autonomous AI workforce.
- Do not enable spending, purchases, refunds, paid AI, or external customer actions without explicit owner approval.

