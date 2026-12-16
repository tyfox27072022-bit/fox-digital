# Deploy to Cloudflare

The public website and owner dashboard are served from Cloudflare Pages. The API and hosted-customer runtime are served by the separate `fox-digital` Cloudflare Worker.

## Current production state

- Public website and owner dashboard: https://foxdigital.pages.dev/ and https://foxdigital.pages.dev/app/
- API Worker: https://fox-digital.quinnlanfox20.workers.dev/
- Latest site configuration and legal trader details are committed in `site.config.json`.
- Cloudflare Pages production deployment for main commit `f37e750336fddcea0f2f9de92dffdeb35a9ee745` completed successfully on 2026-12-10.
- Pages deployment and Worker deployment are separate. A successful Pages build does not prove that the API Worker is running the same source commit or has the required bindings.
- Deployment success is not the same as a browser-level or end-to-end verification. See [STATUS.md](STATUS.md).

## Before accepting customers

- Review the privacy notice and terms against the actual business, providers and customer process. The current pages are starter drafts, not legal advice.
- Complete a browser-level check of the public site, enquiry form and dashboard.
- Review the consumer cancellation process, refund policy and service delivery terms before taking consumer orders.
- Complete the ICO fee self-assessment and HMRC/self-employment checks where applicable.
- AI inference is currently disabled in production. The public privacy notice says enquiry content is not sent to an AI model under the current configuration. If a provider is enabled in a future release, review its pricing and data-processing terms and update the notice before sending any customer information.
- Add edge-level rate limiting and monitoring for public endpoints.
- Keep all public marketing, customer messages, approvals and money movement subject to owner review.

## GitHub / Cloudflare Workers Builds

The repository is connected to Cloudflare Workers Builds on branch `main`.

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- The D1 database ID in `wrangler.toml` must remain the production database ID.
- Production D1 was checked read-only on 2026-12-10: migrations `0001_init.sql` through `0021_agent_queue_dependencies.sql` are recorded in `d1_migrations`. New migrations must use the next number and be committed under `apps/api/migrations/`. Re-check the target database before applying anything; local and production migration state can differ.
- Cloudflare Workers Builds deploys Worker code and assets; do not assume it automatically applies D1 migrations. Apply a reviewed migration explicitly with `npx wrangler d1 migrations apply fox-digital --remote` before deploying code that depends on it.



Shared customer-hosting links are generated on the trusted public origin. Requests through the production Pages proxy therefore return `https://foxdigital.pages.dev/hosted/<slug>/`; the Pages `hosted` Function forwards those requests to the Worker. Direct Worker API requests retain the Worker origin.

## Pages Functions bindings

The production Pages project has a Service binding named `API` pointing to the `fox-digital` Worker in its `production` environment. The API proxy uses this binding to preserve the visitor address for rate limiting. Keep this binding production-only: Pages preview deployments must not connect to the live API or D1 data. The separate `functions/hosted/[[path]].js` Function forwards public `/hosted/*` customer-site requests to the Worker; it allows only GET and HEAD.

## Windows 11 deployment

From PowerShell in the repository folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1
```

Linux/manual deployment:

```sh
npm install
npm run build
npx wrangler deploy
```

Do not run a production deployment with unreviewed schema changes. Back up production D1 first and keep the backup private.

## Existing owner account and authentication

The production D1 already contains one owner account. Do not repeat first-time setup or delete the account as a routine troubleshooting step.

- `AUTH_PEPPER` and `SETUP_TOKEN` are Worker secrets. Keep them private and use a password manager to generate strong values. `AUTH_PEPPER` must be at least 32 characters; custom-domain ownership verification fails closed if it is missing or shorter.
- Never change `AUTH_PEPPER` after account creation; doing so can invalidate password verification and changes the expected custom-domain TXT challenge values. If it must ever be rotated, plan and coordinate the account and all domain-verification updates together.
- Keep `PBKDF2_ITERATIONS` at its configured value unless a measured Cloudflare CPU-limit problem requires a deliberate change.
- Optional: put Cloudflare Access in front of `/app/` for an additional access layer.
- There is currently no password-reset email flow; protect the owner credentials carefully and document a secure recovery procedure.

## AI providers and the zero-spend policy

Production AI inference is deliberately disabled. The Worker may have an AI binding and provider credentials configured, but credentials do not mean a provider is allowed to run.

- Production values are `AI_DAILY_LIMIT=0`, `EXTERNAL_AI_ENABLED=0`, `ALLOW_PAID_AI=0`, and `ALLOW_CLOUDFLARE_AI=0`.
- These settings block external Groq/Gemini/OpenRouter calls and Cloudflare Workers AI invocations. Do not change them as part of routine deployment.
- The business workflows continue using deterministic rules and templates. AI-assisted wording is unavailable while the zero-spend policy is active.
- A provider advertised as "free" may still have account limits, trial conditions, billing requirements, or terms that can change. Do not enable a provider until its current pricing, quota, account billing settings, data handling, and hard usage caps have been checked.
- Never put API keys in Git, public variables, screenshots or chat. Keep keys in Cloudflare Worker secrets.
- Any future AI feature must use an explicit provider allow-list, a strict daily cap, auditable quota reservations, and a kill switch. Do not send passwords, payment-card details, or other sensitive information to AI providers.
- AI-generated customer communications, published marketing, financial decisions, purchases, refunds and external commitments remain subject to owner approval.

To verify production configuration, inspect the Worker settings in Cloudflare and confirm all four zero-spend values above. A local `wrangler.toml` value alone does not prove that production has received the configuration.

## Stripe webhook and embedded checkout

The Worker accepts signed Stripe snapshot events at:

`POST https://fox-digital.quinnlanfox20.workers.dev/api/stripe/webhook`

The receiver verifies the raw request body and Stripe signature timestamp (five-minute tolerance), accepts supported event types, and stores event IDs with a unique key so duplicate deliveries are idempotent. The webhook also reconciles embedded checkout orders using their metadata order ID and Checkout Session ID.

Supported events include:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `payment_intent.succeeded`
- `payment_intent.payment_failed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `charge.refunded`
- `charge.dispute.created`
- `charge.dispute.closed`

Configured Worker bindings include:

- `STRIPE_SECRET_KEY`: secret key stored as a Worker secret.
- `STRIPE_PUBLISHABLE_KEY`: publishable key stored as a Worker secret-text binding.
- `STRIPE_WEBHOOK_SECRET`: signing secret for the webhook destination, stored as a Worker secret.

The owner confirmed that the existing Stripe secret and webhook signing secret are for the same account and endpoint. Secret values cannot be read back through the Cloudflare settings API, so this cannot be independently verified from the stored values.

**Important:** With the Stripe keys configured, public checkout may create live Checkout Sessions. It has not been tested end-to-end. No live payment or webhook delivery was made during verification. Do not invite customers to pay until a separately approved Stripe test-mode plan has verified checkout, webhook delivery, order state transitions, refunds/cancellations and subscription lifecycle. Do not use live payment methods for testing.

The public checkout endpoint limits each normalized email address to five checkout-session creation attempts per rolling hour. This is an abuse-control measure, not a substitute for edge-level rate limiting or fraud monitoring. The checkout API uses a fixed server-side service catalogue and does not accept prices from the browser. Website Care is a separate monthly subscription. Qualifying one-off projects collect the configured deposit; the remaining balance must be invoiced separately.

A verified checkout-session success event marks the corresponding order paid only when the event says `payment_status=paid` and the metadata order ID, `client_reference_id`, exact amount, currency and session ID all match the stored order. A verified async failure marks an unpaid matching order as failed; it cannot downgrade an already-paid order. A fast success webhook may attach its session ID if the order has not saved one yet.

The webhook inbox is an audit/reconciliation signal for supported events. An inbox row by itself is not proof that an unrelated invoice, refund or subscription has been fully reconciled.

## Backups and operations

- Back up D1 before migrations: `npx wrangler d1 export fox-digital --remote --output backup.sql`. Store the backup privately and do not commit it.
- Test the restore procedure using a non-production copy before relying on backups.
- Check Worker metrics for CPU usage; the free plan has strict per-invocation limits.
- Review activity/audit logs and pending approvals regularly.
- Do not enable automatic customer messaging, public marketing, or money movement without explicit owner review and approval.


## Production smoke checks

The daily uptime workflow checks the public Pages homepage, the API health endpoint through `foxdigital.pages.dev`, and a safe unknown-slug `/hosted/*` request. The hosted-site probe expects the Worker-generated plain-text 404 response, which verifies the Pages Function forwards hosted paths without needing a real customer site or touching customer data.
