# Fox Digital completion audit

Audit date: 8 December 2026  
Audit scope: read-only review of the current `main` branch and repository metadata.  
Working branch: `work/fox-digital-completion-phase-1`

This is an engineering work plan, not a declaration that any item is complete. Production has not been changed.

## Verified foundations

- Public enquiry intake and private enquiry-status token flow exist.
- Public checkout session creation and checkout-order retrieval routes exist.
- Stripe webhook signature verification and checkout fulfilment logic exist.
- Owner dashboard/API and project workflow foundations exist.
- Hosted-site records, public hosted-site delivery, hosting checkout and billing-portal routes exist.
- Automated Node tests exercise a substantial enquiry-to-handover workflow.
- The working branch's GitHub Actions run #47994879919 passed `npm test` and `npm run build` on both Ubuntu and Windows.

## Confirmed gaps or items needing verification

1. **Browser-level customer journey:** the status document says the public site, mobile layout, dashboard login and enquiry journey have not had a completed browser-level verification.
2. **Website output:** current status documentation says website packs produce a single page with sections, not a multi-page site.
3. **Automation output:** current status documentation describes automation output as a starter implementation requiring adaptation.
4. **Customer accounts and recovery:** current status documentation records one owner account and no password-reset email flow. A full customer account experience is not yet verified.
5. **Customer hosting lifecycle:** hosted-site and subscription foundations exist, but customer-facing domain verification/activation, SSL lifecycle, renewals, suspension, restore, export and backups need end-to-end verification.
6. **Custom domains:** the current public domain-request route validates a private management token, checks plan eligibility and stores the requested hostname as pending. The inspected route does not itself demonstrate DNS ownership verification or provisioning/activation with Cloudflare.
7. **Customer-owned payments:** the inspected Stripe code handles Fox Digital's own checkout and hosting subscriptions. No connected-account onboarding/routing for customers' own businesses was found in the reviewed code.
8. **Security and operations:** edge-level rate limiting, owner recovery, backup restoration, monitoring and provider billing/privacy reviews remain launch checks in the status document.
9. **Live payments:** do not run live payment tests. Any checkout/webhook verification must use an explicitly approved test-mode plan and must not alter the existing production payment configuration.

## Existing customer-hosting / AI work

Draft PR #31 (`feature/complete-customer-hosting`) contains 18 changed files and substantial hosting/AI-provider work. GitHub reports that branch as non-mergeable against the current base; it is 54 commits ahead and 32 behind. Its own description says additional provider API keys are not configured and its tests mock provider responses. Do not merge it wholesale. Review its changes file-by-file and selectively port only verified, compatible improvements.

## Recommended implementation sequence

### Phase 1 — prove current behaviour and protect existing flows
- Add/complete browser-level smoke tests for public pages, enquiry, owner login and dashboard.
- Expand regression tests around checkout order creation, Stripe webhook idempotency and hosting lifecycle without using live payment credentials.
- Record test evidence and any reproducible defects.
- Preserve the existing Fox Digital checkout, Stripe account, webhook and invoicing behaviour.

### Phase 2 — customer access and fulfilment
- Decide between full customer accounts and hardened private order links.
- If accounts are introduced, add customer registration, sign-in, verification, recovery and tenant-level authorisation.
- Ensure service-specific checkout requirements flow into the correct project builder.
- Complete multi-page website generation and improve non-website service outputs.
- Add preview, revision, approval and delivery controls.

### Phase 3 — customer hosting
- Complete tenant-isolated hosting management.
- Implement domain ownership verification and actual Cloudflare custom-domain provisioning, including root/www handling and HTTPS status.
- Complete subscription lifecycle, usage limits, backups/restores, suspension/reactivation and customer export.
- Verify Cloudflare product eligibility, free-tier limits and current costs before enabling optional services.

### Phase 4 — payments for customers' own websites
- Evaluate Stripe Connect or a suitable alternative for UK customer businesses.
- Confirm provider eligibility, fees, responsibilities and legal implications before implementation.
- Implement connected-account onboarding, readiness checks, server-side checkout, signed webhooks, refunds/disputes and per-customer reporting.
- Keep each customer's funds and payment records separate from Fox Digital's own checkout.
- Use test mode only until separately approved for live use.

### Phase 5 — security, compliance and release
- Verify tenant isolation, abuse controls, secure sessions, secrets handling and audit trails.
- Complete privacy, consumer, ICO/HMRC and payment-platform responsibility reviews.
- Verify backup restoration, rollback and incident response.
- Obtain explicit approval before production migrations, deployment, paid-service activation or live payment changes.

## Safety constraints

- Do not reset or recreate the production database or owner account.
- Do not call first-time setup against production.
- Do not change the existing Fox Digital checkout/payment implementation unless a concrete defect is reproduced and separately approved.
- Do not deploy, run production migrations, activate paid services or send customer communications without explicit approval.
- Keep implementation work on the separate working branch and use reviewable commits.
