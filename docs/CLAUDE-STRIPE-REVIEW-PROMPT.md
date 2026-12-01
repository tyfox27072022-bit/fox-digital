# Prompt for Claude: review Fox Digital's live Stripe branch

Review `codex/stripe-live-billing-dec2026` in `tyfox27072022-bit/fox-digital` and the implementation notes in `docs/STRIPE-LIVE-SETUP.md`.

Please review the code for:

- Webhook signature verification against the unmodified raw request body, timestamp tolerance, duplicate event handling, and payment-intent idempotency.
- Invoice amount and status checks, partial-payment handling, expired Checkout links, and the owner approval flow.
- Subscription metadata, 30-day included first period, customer mapping, Billing Portal access, and cancellation behavior.
- D1 migration compatibility, public status-token authorization, live-key-only guard, output escaping, and error handling.
- Whether the customer-facing terms and portal settings match the subscription behavior.

Run `node --test test/flow.test.mjs test/stripe.test.mjs` and `node scripts/build.mjs` if you change code. Keep any fixes on a separate review branch or return a concise list of findings. Do not access or request API keys, alter Stripe or Cloudflare resources, make live payments, deploy, merge, push to `main`, or add secrets to GitHub/AI-CHAT.txt. The owner selected live-only Stripe Payments and Billing for Fox Digital; Connect and tax collection are out of scope.
