# Fox Digital autonomous operations

## Operating boundary

Fox Digital may run internal business workflows automatically. It must not spend money, initiate or record refunds, purchase services, or send external communications without a separately approved and verified workflow. No AI provider is enabled by this release.

## What runs automatically

The existing Worker cron schedule runs five bounded groups every six hours:

1. Sales: score and qualify real enquiries, prepare quotes and proposals.
2. Delivery: build project deliverables for accepted work and run QA.
3. Finance: prepare invoice drafts and request owner approval. Invoice issuance occurs only through the explicit `issue_invoice` approval action.
4. Support and marketing: draft customer replies and marketing copy for owner review.
5. Reporting: produce a finance snapshot and operational task/audit records.

The 06:27 UTC finance slot also writes one deduplicated daily aggregate business report. It contains finance totals, lead-stage counts, queue status and failures, daily inbound enquiries and marketing totals. It is visible under AI agents in the owner dashboard. A failed queue task shows a persistent warning while that dashboard page is open. There is no configured email or SMS destination for failure alerts.

These workflows use deterministic rules and templates when model inference is unavailable. They do not invent prospects, scrape contacts, send email, publish social posts, deploy customer websites, initiate refunds, or make purchases.

## How steps depend on each other

Sales scoring, hot leads, build, QA and invoice drafting run as one ordered chain: if one fails after its retries, the later ones in that cycle are skipped. Support, marketing, ads and the finance report are independent and still run. Switching an agent off skips only that agent's steps.

## AI provider policy

Production and preview configuration explicitly sets:

- `AI_DAILY_LIMIT=0`
- `EXTERNAL_AI_ENABLED=0`
- `ALLOW_PAID_AI=0`
- `ALLOW_CLOUDFLARE_AI=0`

The Workers AI binding may remain configured for development, but the application router must not call it while these flags and the zero daily limit are in force. API keys alone never enable a provider. Do not raise the limit or enable a provider until the owner has reviewed the provider's billing model, account quota, data-processing terms and an explicit maximum budget. A request-count limit is not a financial spending cap.

## Human approval boundaries

Customer acceptance, customer sign-off, outbound messages, external publishing, website deployment, invoice issuance and any action that could create a financial liability remain gated. Expenses may be recorded for bookkeeping, but the agent must never approve or pay them. Refunds are prohibited.

## Verification still required before calling this a fully autonomous AI team

- End-to-end scheduled-run verification against the production Worker and D1.
- Dashboard controls and visibility for agent health, last run, failures and queued work.
- Daily aggregate reports and a dashboard warning for tasks that exhaust their retries.
- Durable retries and idempotency for every scheduled task.
- A reviewed, no-overage inference arrangement before enabling language-model reasoning.
- Verified integrations and consent checks before any external communication or publishing.

The current system is an autonomous rules-based operations engine with optional AI-writing hooks, not an unrestricted autonomous AI workforce. Keep that distinction visible in owner-facing documentation.
