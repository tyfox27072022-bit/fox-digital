# Stripe live payments and Billing

Fox Digital's integration uses its existing quote, invoice, and customer flows. It accepts live payments for Fox Digital only. Client businesses configure their own Stripe accounts on the websites handed over to them; this project does not use Connect. Stripe Tax is off because the owner said Fox Digital is not currently registered or collecting VAT.

The Worker is deliberately live-only: `STRIPE_MODE="live"` is set in `wrangler.toml`, and the API refuses test keys. No Stripe products, prices, payment links, subscriptions, or charges are pre-created by this code.

## Live account setup

1. In the live Stripe Dashboard, create a restricted secret key for this Worker. Grant only the live API permissions required for Checkout Sessions, Billing Portal Sessions, customer access, and subscription status. Prefer a restricted `rk_live_` key over a full secret key.
2. Apply all pending D1 migrations to the verified production database before deploying code. This candidate adds `0004_auth_security.sql`, `0005_owner_notifications.sql`, and `0006_customer_accounts.sql` after `0003_stripe.sql`.
3. In Stripe's live Webhooks settings, add `https://fox-digital.quinnlanfox20.workers.dev/api/stripe/webhook` and subscribe to:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
4. Copy that endpoint's live signing secret into the Cloudflare Worker secret `STRIPE_WEBHOOK_SECRET`.
5. Add the restricted live key as the Cloudflare Worker secret `STRIPE_SECRET_KEY`. Never place either secret in `wrangler.toml`, source code, `site.config.json`, GitHub, AI-CHAT.txt, or chat.
6. In Stripe Billing's Customer Portal settings, enable payment-method updates and subscription cancellation. Set cancellation to take effect at the end of the current billing period, matching the site terms.
7. Configure owner email verification as described in [DEPLOY.md](DEPLOY.md), then sign in to `/app/` and confirm Settings and Invoices show live Stripe as connected.

`wrangler secret put` deploys a new Worker version immediately. The Cloudflare dashboard's Worker Variables and Secrets page is also suitable. Make sure the webhook endpoint and secrets are both in live mode; Stripe keeps test and live webhook secrets separate.

## Customer flow

- The owner issues an invoice through the existing approval flow, then creates or renews its Stripe Checkout link from the Invoices page. The link is saved into the private customer status page and the downloadable invoice. It expires with its Checkout Session; the owner can renew it.
- Signed Stripe webhooks record successful one-time payments in D1 and update invoice balances. Forged signatures are rejected. Duplicate webhook event IDs and payment intents are idempotent.
- A customer whose accepted quote includes Site care can start a monthly subscription through the private status page. The first 30 days are included in the accepted project price; Stripe starts the recurring charge after that period at the agreed monthly amount.
- Customers can open Stripe's hosted Billing Portal from their private status page to update payment details or cancel their subscription.

## Database and deployment

Before deploying the new Worker code, apply the migration to the existing production database:

```powershell
npx wrangler d1 migrations apply fox-digital --remote
npx wrangler deploy
```

Also configure Worker secrets `OWNER_EMAIL`, `OTP_PEPPER`, `RESEND_API_KEY`, and `RESEND_FROM` for owner sign-in and customer email verification. `AUTH_PEPPER` and `SETUP_TOKEN` remain required. Do not start using customer accounts before the migration and verified Resend sender are confirmed.

The migration adds Stripe references and webhook records to D1. It does not create customers, products, subscriptions, or payments. If deployment is driven by GitHub, run the migration first; the normal build alone does not apply remote D1 migrations.

## Verification and limits

The local suite verifies the existing quote-to-invoice workflow, live-key mode guard, Stripe form encoding, webhook signature and timestamp checks, invalid signature rejection, duplicate event handling, and the site build. It does not create a live Stripe object or charge a card. Once the owner has installed the live secrets and webhook endpoint, use a real customer-approved invoice or site-care signup to verify Stripe's live delivery; never create a charge solely as a test.

The site build still requires `legalName`, `businessAddress`, and `contactEmail` in `site.config.json`. These are intentionally left blank until the owner supplies the correct public business details.
