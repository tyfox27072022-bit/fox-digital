# Deploy to Cloudflare

One Worker serves the public site at `/`, the owner dashboard at `/app/`, and API routes at `/api/`.

## Before accepting customers

Do not open public trading or embedded checkout until the launch blockers in [STATUS.md](STATUS.md) are cleared.

- Complete `legalName`, `businessAddress` and `contactEmail` in `site.config.json`. These values are embedded into public static pages at build time. Do not put a private home address in the public repository unless you have consciously chosen to publish it; consider a suitable service address.
- Review the privacy notice and terms against the actual business, providers and customer process.
- Configure the genuine matching Stripe publishable key as the Worker variable `STRIPE_PUBLISHABLE_KEY`. Obtain it directly from the Fox Digital Stripe Dashboard. Never invent a key or expose `STRIPE_SECRET_KEY`.
- Confirm the secret key and webhook signing secret belong to the intended Stripe account and endpoint. Secret values cannot be read back through the Cloudflare settings API.
- Keep live checkout closed until a separate, explicitly approved test plan has been completed in Stripe test mode.

## GitHub / Cloudflare Workers Builds

The repository is connected to Cloudflare Workers Builds on branch `main`.

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- The D1 database ID in `wrangler.toml` must remain the production database ID.
- Production migrations 0001–0009 have been recorded. New migrations must use the next number and be committed under `apps/api/migrations/`.
- Cloudflare Workers Builds deploys Worker code and assets; do not assume it automatically applies D1 migrations. Apply a reviewed migration explicitly with `npx wrangler d1 migrations apply fox-digital --remote` before deploying code that depends on it.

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

- `AUTH_PEPPER` and `SETUP_TOKEN` are Worker secrets. Keep them private and use a password manager to generate strong values.
- Never change `AUTH_PEPPER` after account creation; doing so can invalidate password verification.
- Keep `PBKDF2_ITERATIONS` at its configured value unless a measured Cloudflare CPU-limit problem requires a deliberate change.
- Optional: put Cloudflare Access in front of `/app/` for an additional access layer.

## AI providers

Cloudflare Workers AI is bound as `AI`. Groq and Gemini are optional external providers.

- External routing is disabled unless Worker variable `EXTERNAL_AI_ENABLED=1` is set.
- Provider API keys must be stored as Worker secrets named `GROQ_API_KEY` and/or `GEMINI_API_KEY`. Never put keys in Git, public variables, screenshots or chat.
- Provider order is Groq, Gemini, then Cloudflare Workers AI when the corresponding providers are enabled and configured.
- Optional model overrides: `GROQ_MODEL` (default `openai/gpt-oss-120b`) and `GEMINI_MODEL` (default `gemini-2.5-flash`).
- Provider accounts have their own quotas, terms and billing settings. A free tier is not a guarantee against charges if the account is upgraded or billing is enabled. Review each provider's current terms and privacy settings before sending customer information.
- The public privacy notice explains that enquiry details may be sent to the configured AI provider. Keep it accurate if provider configuration changes.
- Review all AI-generated text before sending it to a customer.

## Stripe webhook and embedded checkout

The Worker accepts signed Stripe snapshot events at:

`POST https://fox-digital.quinnlanfox20.workers.dev/api/stripe/webhook`

The receiver verifies the raw request body and Stripe signature timestamp (five-minute tolerance), accepts only supported event types, and stores event IDs with a unique key so duplicate deliveries are idempotent. The webhook also reconciles embedded checkout orders using their metadata order ID and Checkout Session ID.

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

Required Worker bindings:

- `STRIPE_SECRET_KEY`: secret key as a Worker secret.
- `STRIPE_PUBLISHABLE_KEY`: matching publishable key as a Worker variable. This is currently absent from the verified production settings.
- `STRIPE_WEBHOOK_SECRET`: signing secret for this exact webhook destination, stored as a Worker secret.

The public checkout endpoint limits each normalized email address to five checkout-session creation attempts per rolling hour. This is an abuse-control measure, not a substitute for edge-level rate limiting or fraud monitoring. The checkout API uses a fixed server-side service catalogue. It does not accept prices from the browser. Website Care is a separate monthly subscription. For qualifying one-off projects, the checkout collects the configured deposit and retains the contract total on the order for the remaining balance to be invoiced separately.

A verified checkout-session success event marks the corresponding checkout order paid only when the event says `payment_status=paid` and the metadata order ID, `client_reference_id`, exact amount, currency and session ID all match the stored order. A verified async failure marks an unpaid matching order as failed; it cannot downgrade an already-paid order. A fast success webhook may attach its session ID if the order has not saved one yet.

The webhook inbox is an audit/reconciliation signal for supported events. An inbox row by itself is not proof that an unrelated invoice, refund or subscription has been fully reconciled.

## Backups and operations

- Backup D1 before migrations: `npx wrangler d1 export fox-digital --remote --output backup.sql`. Store the backup privately and do not commit it.
- Check Worker metrics for CPU usage; the free plan has strict per-invocation limits.
- Review Activity/audit logs and pending approvals regularly.
- Do not enable automatic customer messaging, public marketing, or money movement without explicit owner review and approval.
