# Deploy to Cloudflare (free plan)

One Worker serves everything: public site `/`, owner dashboard `/app/`, API `/api/`.

## Before real customers
Fill in legalName, businessAddress and contactEmail in `site.config.json` (see LEGAL.md). A public repository exposes whatever you commit.

## Option A: GitHub (Cloudflare Workers Builds)
- Build command `npm run build`, deploy command `npx wrangler deploy`, branch `main`.
- `database_id` in wrangler.toml must be your real D1 database ID.
- **Database changes are not applied by this.** The production migration history currently runs through `0009`. Keep new migrations numbered after that, and apply them with `npx wrangler d1 migrations apply fox-digital --remote` before deploying.
- Add secrets in Cloudflare: Workers & Pages > fox-digital > Settings > Variables and Secrets. Type **Secret**: `SETUP_TOKEN` (random, 16+ characters) and `AUTH_PEPPER` (a different random value, 32+ characters). Use a password manager to generate them.
- Never change or delete `AUTH_PEPPER` after creating your account: your password would stop working.

## Option B: from your computer
Windows: `powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1`
Linux: `npm install && npm run deploy`

## First sign-in
Open `/app/`, enter the setup token, create the owner account, then AI / settings > Test AI.

## Free plan limits
- 10 ms CPU per request and per cron run; 50 D1 queries per invocation. Tests check queries; check CPU in Workers > Metrics.
- Sign-in shows error 1102: set `PBKDF2_ITERATIONS` to 25000, redeploy and use a long unique passphrase. If you cannot sign in at all, delete the row in `users` and set up again.
- One cron trigger is used. The account allowance is 5, shared with your other Workers.

## Optional
- Cloudflare Access in front of `/app/` limits who can load the dashboard.
- Web Analytics: put the token in `cloudflareAnalyticsToken` and redeploy.
- Backup: `npx wrangler d1 export fox-digital --remote --output backup.sql` (keep it private).

## Optional external free-tier AI providers

Cloudflare Workers AI remains available as the final fallback. Gemini and Groq are optional and are **disabled unless explicitly enabled**.

1. Create your own API keys in the official provider consoles. For Groq, stay on the **Free** account tier: upgrading to Developer requires a payment method and usage is billed. Do not add a payment method or upgrade. For Gemini, use the free tier and do not switch the project to paid billing.
2. From PowerShell in the repository folder, add each key as a Worker secret (paste the key only into the Wrangler prompt; never into chat or Git):
   `npx.cmd wrangler secret put GROQ_API_KEY --name fox-digital`
   `npx.cmd wrangler secret put GEMINI_API_KEY --name fox-digital`
3. Enable the external-provider router by adding the Worker variable `EXTERNAL_AI_ENABLED=1` in Cloudflare Workers & Pages > fox-digital > Settings > Variables and Secrets, then deploy.
4. Optional model overrides: `GROQ_MODEL` (default `openai/gpt-oss-120b`) and `GEMINI_MODEL` (default `gemini-2.5-flash`).

Provider order is Groq, Gemini, then Cloudflare Workers AI. Failed providers are recorded in Activity logs and the next provider is tried. The dashboard lists configured/enabled providers and the Test AI action displays the provider, model and response.

**Free-tier and privacy warning:** Gemini's free tier is available only for selected models and has usage limits; Google states free-tier content may be used to improve its products. Do not send sensitive customer data to it. Groq's Free account has rate limits; upgrading to Developer requires a payment method and charges for usage. This app does not select a paid product deliberately, but cannot prevent charges if you upgrade or enable billing in a provider account. Keep both accounts on their free tiers, check current quotas, and never paste API keys into GitHub source files or ChatGPT.


## Stripe webhook inbox

The Worker accepts signed Stripe snapshot events at `POST /api/stripe/webhook`. Set the endpoint's signing secret as the Worker secret `STRIPE_WEBHOOK_SECRET`; never put it in GitHub, browser code or this file. The receiver verifies the raw request body and the `Stripe-Signature` timestamp (five-minute tolerance), accepts only the event types it needs, stores event IDs with a unique key, and returns success for duplicate deliveries.

For the first release, webhook events are an **inbox and audit signal only**. They do not mark invoices paid, match a global Payment Link to an invoice, activate customer entitlements, or issue refunds. Existing Payment Links are shared by service and are not invoice-specific; amount and email alone are not safe invoice identifiers. Review the event in Finance, verify the payment in Stripe, then record it against the correct invoice. This avoids assigning one customer's payment to another customer's invoice.

In Stripe Workbench, create a live webhook destination pointing to:

`https://fox-digital.quinnlanfox20.workers.dev/api/stripe/webhook`

Subscribe only to the required event types:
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

After the Worker version containing this endpoint is deployed, add the webhook destination and save the signing secret in Cloudflare Worker secrets. Do not create the destination before deployment: Stripe would retry deliveries to an endpoint that is not ready. Use Stripe's test mode and a separate test endpoint secret for testing; never paste secrets into chat or commit them.

## On-site Stripe checkout

The public catalogue now uses Stripe Embedded Checkout rather than service-level Payment Links. Customers select one or more fixed-price services, enter their contact details, and complete card payment inside `/checkout.html`. Website Care is a separate monthly subscription. Card data is handled by Stripe and is never stored in D1.

Before enabling checkout, configure these Worker bindings:
- `STRIPE_SECRET_KEY`: Stripe secret key stored as a Worker secret. Use a test-mode key for initial testing.
- `STRIPE_PUBLISHABLE_KEY`: matching Stripe publishable key as a Worker variable (it is designed to be public, but must belong to the same Stripe mode/account as the secret key).
- `STRIPE_WEBHOOK_SECRET`: the signing secret for the webhook destination configured for this Worker.

Migrations `0008_checkout_orders.sql` and `0009_stripe_webhook_inbox.sql` create the checkout order and webhook inbox tables. Both are recorded as applied in production D1. The checkout service deliberately rejects unknown service codes and calculates amounts from `packages/shared/pricing.js`; it never accepts a price sent by the browser. Projects over £150 collect the existing 50% deposit first, with the full project value retained on the order and the remaining balance invoiced separately. Website Care can only be checked out by itself. The webhook marks an order paid only when a verified `checkout.session.completed` or `checkout.session.async_payment_succeeded` event says `payment_status=paid` and its metadata order ID matches the order. The session ID must match the stored ID, unless the order has no session ID yet; in that case the verified event may attach its own session ID. This handles a webhook arriving before the API finishes saving the Checkout Session ID. A late async failure cannot regress an already-paid order. This logic is covered by regression tests, but the latest change still needs CI and deployment confirmation.

For testing, use Stripe test mode and a test-mode webhook destination. Verify a one-off purchase, a failed payment, a duplicate webhook delivery, and a Website Care subscription/cancellation flow before accepting customer payments. Do not use real customer payments as a test. The matching live publishable key must be supplied from the Fox Digital Stripe Dashboard and configured as `STRIPE_PUBLISHABLE_KEY`. Confirm that the secret key and webhook signing secret belong to the same live Stripe account and endpoint before opening checkout to customers.
