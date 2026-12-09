# Fox Digital — Completion Checklist

**Tracking branch:** `work/fox-digital-completion-phase-1`  
**Base:** `main`  
**Last updated:** 2026-12-08

This is the working delivery checklist for Fox Digital. Items are only marked complete when implementation and relevant verification are present on this branch. Production deployment, live customer actions, paid services, production data changes and live payment configuration remain gated on explicit owner approval.

## Status key
- [x] Implemented and verified on the work branch
- [~] Partially implemented, needs further work or verification
- [ ] Not yet complete
- [!] Requires owner approval, external account/service, legal/accounting advice, or a production decision

## 1. Foundations and scope
- [x] Maintain a separate completion branch; keep production untouched.
- [x] Run CI on Ubuntu and Windows for the current implementation batch.
- [~] Maintain a single source-of-truth service catalogue, pricing and scope descriptions.
- [ ] Complete a full requirements-to-feature traceability review.

## 2. Public website and customer experience
- [~] Public website and enquiry intake exist.
- [~] Privacy acceptance and basic abuse/rate limiting exist on public intake.
- [~] Chromium checks at 375, 768 and 1366 px: no overflow, unlabelled fields or broken internal links. Contrast, screen reader and other browsers not checked.
- [~] Help and support page added; standard delivery timelines still need an owner decision.

## 3. Customer accounts, sign-in and access
- [~] Owner authentication and session protections exist; do not replace without a verified reason.
- [x] Customer order/status access uses a private token; order ID guessing is not accepted as authentication.
- [ ] Implement and verify secure customer email delivery and lost-link recovery.
- [ ] Review account recovery, session expiry, rate limits and security logging end-to-end.

## 4. Orders, checkout and project creation
- [~] Existing Fox Digital checkout, Stripe payment and invoicing flow is in place; preserve it unless a verified defect is found.
- [x] Hosting checkout intent reservation prevents duplicate concurrent checkouts.
- [x] Stripe webhook fulfilment uses an atomic claim to prevent duplicate fulfilment; stale or interrupted paid-order claims are reclaimed by bounded scheduled recovery.
- [x] Subscription webhook identity is bound to the matching site, plan and checkout reservation.
- [x] Project rebuilds with existing deliverables require explicit overwrite confirmation; the owner dashboard sends the explicit confirmation only after the warning is accepted.
- [ ] Complete full checkout failure, refund, dispute and reconciliation testing.

## 5. AI builders and service delivery
- [~] Website, landing, Discord, automation and maintenance project types have builders/scaffolds.
- [x] Automation intake requirements are preserved in a client brief and implementation plan.
- [x] Automation starter scaffold does not send unapproved outbound email.
- [x] Website services other than landing pages build separate pages; QA checks every page and page link.
- [x] Services without a generator (SEO, social, branding, Google Business, email, templates, store, chatbot, CRM, rush) get a delivery pack with their brief and steps.
- [ ] Real generators (logos, posts, chatbots) are not built; those are done by hand.
- [ ] Add robust runtime/browser QA beyond heuristic file checks.
- [ ] Define clear completion criteria and acceptance tests for each service.

## 6. AI agents and automation
- [~] Rule-based departments, scheduled cycles and approval-gated actions exist.
- [~] AI assistance is optional and free/template fallback exists.
- [ ] Audit every agent for bounded execution, idempotency, retries and safe failure.
- [ ] Complete monitoring and operator controls for agent failures and usage limits.

## 7. Project management and fulfilment
- [~] Owner project list, build, QA and deliverable management exist.
- [x] Concurrent webhook fulfilment and scheduled recovery of interrupted paid-order fulfilment have regression coverage.
- [x] Projects have priority, due date and next action; the project list shows them.
- [~] Milestones and multi-person assignment not built (solo business).
- [ ] Complete end-to-end fulfilment workflow for every service type.

## 8. Preview, revisions and customer approval
- [~] Owner website preview and file editing capabilities exist.
- [x] Rebuild overwrite protection prevents silent loss of edited deliverables.
- [x] Customer status links now show a sandboxed website preview for built website projects; access is via the private hashed status token.
- [x] Customers can submit token-authenticated revision requests; requests are length-limited, rate-limited and recorded in lead history/audit logs.
- [x] The last 10 file versions are kept and can be restored.
- [x] Customers approve an exact website version; any later change needs a new approval.
- [~] Per-revision accept/reject tracking is still outstanding.
- [x] Website handover requires customer approval, or the owner's logged record of written approval.

## 9. QA and testing
- [x] CI runs tests and build on Ubuntu and Windows; latest run passed (run #48079929661; both Ubuntu and Windows).
- [x] Regression tests cover private order status tokens, webhook concurrency and interrupted-fulfilment recovery, hosting checkout concurrency, subscription identity and rebuild protection.
- [~] Existing QA checks required deliverable files and service-specific outputs.
- [x] `scripts/browser-check.py` (also run in CI) covers public pages at 3 sizes, enquiry, preview, approval, support message and dashboard.
- [ ] Full accessibility audit and cross-browser runs.
- [ ] Add migration/restore and failure-recovery tests.

## 10. Owner dashboard and administration
- [~] Owner dashboard includes leads, projects, approvals, finance and operational views.
- [x] Dashboard tables over 10 rows have search and 25-row pages; lists load up to 1,000 rows.
- [ ] Mobile review of the dashboard.
- [ ] Add safe configuration validation, audit views and operational health indicators.

## 11. CRM, communications and support
- [~] Lead intake, lead scoring, quotes, conversations and message records exist.
- [ ] Integrate a transactional email provider only after owner approval and configuration.
- [ ] Delivery receipts, bounce handling and automatic notifications need an email provider (owner decision).
- [x] Customers can send support messages from their status page; the owner sees, replies by email and closes them.

## 12. Customer hosting and domains
- [x] Hosting checkout and subscription identity protections have regression tests.
- [x] Hosting subscription state rejects stale webhook updates and does not reactivate a cancelled subscription; regression tests cover delayed and same-second events.
- [x] Customer HTML, SVG and XML served on the shared Workers hostname are sandboxed without same-origin privileges.
- [~] Hosted-site serving checks site/subscription status and grace handling; full lifecycle/portal verification remains open.
- [x] Custom domains need a TXT ownership record, checked over DNS-over-HTTPS before activation.
- [~] Attaching the hostname in Cloudflare is still manual.
- [x] Billing portal session creation is bound to the customer identified by the private site token; cancelled subscriptions are rejected.
- [x] Custom-domain requests require an eligible active subscription (or payment grace period); hostname uniqueness conflicts return a controlled response.
- [x] Custom-domain serving is gated to Business/Premium; downgrades suspend the custom hostname without deleting its mapping, and upgrades restore it (regression-tested).
- [x] Paid hosting edits are checked against the active plan's file-count and byte quotas; hosted delivery is suspended when stored usage exceeds the current plan after downgrade, with files retained (regression-tested).
- [x] Customer hosting page shows plan file/storage limits, current usage, readable billing state, grace-period guidance and retention behaviour for suspended hosting/custom domains; API usage/grace fields are regression-tested.
- [x] Hosting invoice events are bound to the stored Stripe customer and cannot change access for another customer; renewal recovery clears payment-failure grace state.
- [x] Subscription updates persist the billing-period end and scheduled-cancellation flag; scheduled cancellation keeps service active until Stripe confirms cancellation.
- [x] A cancelled hosting subscription can be restarted only through a fresh reserved checkout and a different paid Stripe subscription; old subscription events remain terminal.
- [~] Cancellation, failed-payment, grace-expiry and out-of-order webhook paths have regression coverage; renewal and full billing reconciliation audit remain open.
- [~] Backup, restore and hosting-end procedures are in RUNBOOK.md (restore untested). DNS instructions still open.

## 13. Payments on customers' own websites
- [x] Interim: owner adds the client's own Stripe/PayPal link as a Pay now button (links validated; funds never touch Fox Digital).
- [ ] Full Stripe Connect design needs the owner's decision (see OWNER_DECISIONS.md).
- [ ] Evaluate Stripe Connect or alternatives, current fees, onboarding/KYC and legal obligations.
- [ ] Implement connected-account routing, webhook verification, refunds/disputes and reconciliation only after approval.
- [!] Any live payment-provider setup, fees or account changes require explicit approval.

## 14. Security and data protection
- [x] Private customer status links use hashed tokens; order IDs alone do not grant access.
- [x] Hosting subscription events are checked against checkout intent and identity.
- [x] Project rebuilds protect existing edited deliverables unless overwrite is confirmed.
- [~] Existing authentication, input validation, rate limiting, origin controls and audit logging require full security review.
- [ ] Complete threat model, dependency audit, secret/config review and authorization matrix.
- [x] Per-person data export added; erasure existed; procedures in RUNBOOK.md.
- [ ] Restore rehearsal and breach drill not done.

## 15. Marketing and growth
- [~] Marketing/lead capture and draft marketing content features exist.
- [~] Free-first, anonymous/no-camera marketing approach is the operating preference.
- [ ] Complete SEO, analytics/privacy configuration, landing pages and conversion tracking.
- [ ] Complete directory/social channel plan without fake reviews, spam or unsafe account automation.
- [!] Do not activate paid ads or paid marketing tools without approval.

## 16. UK business administration and compliance
- [~] Starter legal/policy drafts exist; they are not legal advice.
- [ ] Verify privacy notice, terms, cookies, cancellation/refund wording and service contracts.
- [ ] Complete HMRC, ICO/data-protection and business-record obligations assessment.
- [ ] Obtain appropriate professional advice where required.
- [!] Do not represent draft policies as legally approved.

## 17. Technical operations and reliability
- [~] Cloudflare Workers/D1/R2 architecture and CI workflows exist.
- [~] Daily uptime check workflow added; runbook written; restore untested.
- [ ] Review Cloudflare limits, storage, CPU, scheduled jobs, custom domains and cost ceilings.
- [ ] Complete deployment rollback and migration safety procedures.
- [!] No paid resource activation or production migration without approval.

## 18. Final release and launch
- [ ] Complete staging acceptance tests across all critical user journeys.
- [ ] Review security, privacy, accessibility, legal copy and operational runbooks.
- [ ] Obtain owner approval for production release.
- [ ] Deploy through a controlled release and verify health/rollback readiness.
- [ ] Complete post-launch monitoring and incident response checks.

## 19. Definition of complete
Fox Digital is complete only when:
- [ ] Customers can discover services, enquire, receive approved quotes, pay, track progress, review previews, request revisions and approve delivery.
- [ ] Each service type has a reliable builder, QA process and documented handover.
- [ ] Customer-owned payment processing is correctly separated from Fox Digital's own payments.
- [ ] Hosting, domains, renewals, cancellation, backups and support have documented operational paths.
- [ ] Owner controls, audit logs, security, privacy, communications and recovery are verified.
- [ ] CI and staging acceptance pass, and the owner explicitly approves production release.

## Verified work branch changes
- Atomic Stripe webhook fulfilment claim and recovery on batch failure.
- Scheduled, bounded recovery for paid checkout orders left pending or processing after a Worker interruption; legacy claims without a lease timestamp are also recoverable.
- Concurrent hosting checkout intent reservation and expiry-race handling.
- Hosting subscription identity binding to checkout reservation.
- Stripe event ordering and terminal cancellation protections for hosted subscriptions.
- Billing portal customer-identity and cancelled-subscription regression coverage.
- Opaque-origin sandbox for customer HTML, SVG and XML served from the shared Workers hostname.
- Custom-domain eligibility checks, unique-hostname conflict handling and serving-time plan enforcement across downgrade/upgrade.
- Invoice customer-identity binding and renewal recovery regression tests.
- Safe hosting restart after confirmed cancellation with a fresh checkout reservation.
- Customer hosting account usage summary and plain-language billing/grace-period guidance.
- Subscription billing-period and cancel-at-period-end state regression tests.
- Private customer order-status token regression tests.
- Automation client brief and implementation-plan preservation.
- Safe automation starter scaffold with outbound email disabled pending approval.
- Explicit confirmation before rebuilding projects with existing deliverables.

## Added 8 December (branch claude/completion-checklist)
- Hosted sites no longer serve briefs, checklists or access notes.
- Hosted site links point at the Worker, which is what serves them.
- Pages preview builds can no longer call the live API.
- See RUNBOOK.md and OWNER_DECISIONS.md.

- Migrations 0003-0007 (already live) recovered into the repo; new migrations 0013-0018 are pending.

## Release boundary
This checklist tracks branch work only. A passing CI run does not mean production has been deployed. No production deployment, production database migration, live Stripe configuration change, customer communication, paid service activation or destructive production action is authorised by this checklist.
