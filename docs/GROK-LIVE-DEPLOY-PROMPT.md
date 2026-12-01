# Prompt for Grok: deploy Fox Digital's live Stripe integration

You have access to the GitHub repository and Cloudflare. Review `docs/STRIPE-LIVE-SETUP.md` first.

Repository: `tyfox27072022-bit/fox-digital`
Code branch: `codex/stripe-live-billing-dec2026` (use the latest branch/PR shared by Codex)
Cloudflare Worker: `fox-digital`
Public URL: `https://fox-digital.quinnlanfox20.workers.dev/`
Stripe mode: **live only**. Do not switch to test mode.

## Required work

1. Review the branch and its local verification notes. Keep all changes on the feature branch; do not push to `main` or merge the PR.
2. Do not fill `legalName`, `businessAddress`, or `contactEmail` with guesses. The build currently warns that they are blank. Ask the owner to enter the correct public business details before a new production release.
3. Confirm the exact production D1 database and back it up. Apply all pending migrations in order, including `0004_auth_security.sql`, `0005_owner_notifications.sql`, and `0006_customer_accounts.sql`, before deploying matching code. Confirm the migration results.
4. In Stripe live mode, add the webhook endpoint `https://fox-digital.quinnlanfox20.workers.dev/api/stripe/webhook` with events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, and `invoice.payment_failed`.
5. Configure Stripe Billing's Customer Portal to allow payment-method updates and cancellation at the end of the billing period.
6. Put the restricted live API key in Cloudflare Worker secret `STRIPE_SECRET_KEY` and the webhook endpoint's signing secret in `STRIPE_WEBHOOK_SECRET`. Also configure `OWNER_EMAIL`, `OTP_PEPPER`, `RESEND_API_KEY`, and `RESEND_FROM` for the owner and customer email-code flows. Never put secret values in GitHub, this prompt, a commit, logs, or `AI-CHAT.txt`. Do not echo them in your report.
7. Deploy only after the owner has supplied the missing legal details and the live secrets/webhook are configured. Keep `STRIPE_MODE="live"`.
8. Verify Worker health and that the owner dashboard reports Stripe ready. Do not create a live Checkout Session, subscription, or charge just to test. The local suite already covers payment/webhook behavior with mocks.

## Product scope

- Fox Digital accepts payments for its own quoted services and monthly site care.
- Existing owner approval gates remain in place.
- Clients configure their own Stripe accounts on websites handed over to them; do not add Connect.
- VAT collection is not configured because the owner said Fox Digital is not currently VAT-registered/collecting.
- Do not send customer messages, change prices, alter policies, or publish new legal details.

Report the deployed commit, Worker version/status, migration status, webhook mode/events, and whether both secrets are present (presence only, never values). Report anything that remains blocked.
