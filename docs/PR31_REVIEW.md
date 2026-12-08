# Review of draft PR #31 — 8 December 2026

Repository: `tyfox27072022-bit/fox-digital`  
Reviewed branch: `feature/complete-customer-hosting`  
Review target: selectively reuse compatible work on `work/fox-digital-completion-phase-1`.

## Decision

Do not merge PR #31 as a whole. It is non-mergeable against the current base, has substantial branch divergence, introduces a database migration, changes Stripe webhook fulfilment and hosting access, and adds several external AI providers. The feature direction is useful, but the changes need selective integration and further tests.

## Useful work worth retaining after fixes

- Customer hosting page and private management-link flow.
- Hosting plan definitions and subscription lifecycle foundation.
- Separate preview D1 and preview Workers AI bindings.
- Additional AI provider adapters, provided production eligibility, quotas, data handling and provider terms are verified.
- Checkout order fulfilment into lead/customer/project/invoice records.
- Tests for hosting subscription state and checkout fulfilment.

## Findings requiring correction before integration

### 1. Hosting return-page polling uses the wrong HTTP method

In `apps/site/assets/hosting.js`, the initial account lookup calls:

`POST /api/public/hosting/site`

But after returning from Stripe, the polling loop calls:

`GET /api/public/hosting/site?token=...`

The API route in `apps/api/src/index.js` is registered only as POST and reads the token from the JSON body. The polling request therefore cannot match the route and will fail instead of waiting for the subscription webhook to update the account.

**Required fix:** keep the polling request as POST with the token in its JSON body, or explicitly add a carefully validated GET route. Prefer POST to avoid putting the private management token in query strings and server logs.

### 2. Custom-domain activation is manual, not automatic verification

The customer request route stores a hostname with status `pending`. The owner can later mark it active after confirming Cloudflare has attached the hostname and certificate. The Worker then routes requests for that hostname to the site's deliverables.

This is an assisted/manual workflow, not automatic DNS ownership verification or automatic Cloudflare provisioning. The customer-facing page says Fox Digital will attach and activate the hostname, so operational instructions and the actual Cloudflare steps must be clear. Do not advertise automated domain setup until it exists.

### 3. Hosting subscription checkout needs stronger concurrency and identity checks

The subscription checkout endpoint checks whether a subscription already exists, but two concurrent requests can pass that check and create separate Stripe Checkout Sessions. Subscription-event handling should also verify that the Stripe customer and subscription metadata remain bound to the intended hosted site before updating its plan.

**Required fix:** add an atomic checkout-in-progress/idempotency mechanism and validate site, Stripe customer, subscription ID and plan relationships on every lifecycle event. Add tests for duplicate and out-of-order events.

### 4. Checkout fulfilment needs concurrency-safe idempotency

The fulfilment function checks `fulfilment_status` before inserting records, then writes records and marks the order completed. Two concurrent webhook deliveries can both pass the initial check before either marks completion. Most inserts use `INSERT OR IGNORE`, but automatic project build/QA can still be scheduled more than once.

**Required fix:** claim fulfilment atomically (or use a durable job/claim record) before running side effects. Test concurrent duplicate deliveries, not only sequential duplicate deliveries.

### 5. Automatic project build is not yet safe to assume complete

The webhook schedules `buildProject` and `qaProject` after payment. Errors are logged and deferred to a scheduled agent, but the review needs to verify that failed builds are durably retried, visible to the owner, and do not leave a paid order silently marked complete without a usable deliverable.

**Required fix:** durable build status, retry count/backoff, owner-visible failure state and a recovery test.

### 6. AI provider additions need independent provider-by-provider checks

The PR adds OpenRouter, SambaNova, Cohere and NVIDIA NIM. Some are explicitly evaluation-only. A configured key or a mocked adapter test does not establish free production availability, commercial-use permission, privacy suitability, quota reliability or no-billing guarantees.

**Required fix:** retain only providers whose current terms and intended commercial use have been checked. Keep evaluation-only providers unreachable from production. Do not add or enable new production secrets as part of this integration.

### 7. AI usage accounting changes semantics

The PR changes the daily count from all AI audit events to `ai.request` events and writes a request audit before provider attempts. This may be a sound approach, but it changes the meaning of the dashboard's count and needs tests for failed attempts, provider fallback and concurrent requests at the daily limit.

**Required fix:** define the metric as requests or provider attempts, then test that the configured limit cannot be exceeded by concurrent requests.

### 8. Hosting and legal copy must match the real service

The PR adds monthly hosting subscription terms and a seven-day grace period. Before release, verify that the configured Stripe portal permits the promised cancellation/payment-method actions and that the terms, customer communications and actual suspension/restore behaviour agree. Do not state that VAT/Stripe Tax is absent as a substitute for a proper UK tax review.

## Test and release gates

- Run the complete test suite and build on Windows and Ubuntu after each selective port.
- Add regression coverage for the polling method, domain lifecycle, subscription event ordering, concurrent checkout creation, concurrent webhook fulfilment and failed automatic builds.
- Keep the existing Fox Digital checkout, Stripe account, webhook secret and invoicing flow unchanged unless a defect is reproduced and separately approved.
- Do not run live Stripe payments, deploy, apply production migrations, attach customer domains or enable paid services as part of this review.
