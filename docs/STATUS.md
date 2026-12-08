# Verification status

## Tested (Node 22, Linux)
- 6 end-to-end tests: real Worker code and migrations on Node's SQLite (D1 stand-in), full enquiry-to-payment flow, security checks, emergency stop, query limits, Discord logic against a fake Discord API.
- Browser run (Chromium): enquiry form, status page, owner setup, full cycle, every dashboard section opens, ZIP download, phone width.

## Not tested
- Real Workers AI calls and writing quality (tests use a stand-in).
- Real Cloudflare deployment, Wrangler, D1 remote and cron triggers.
- CPU time against the free 10 ms limit.
- PowerShell scripts on Windows 11, `npm run zip` on Windows.
- Live Discord API.
- Android install and Capacitor build.

## Known limits
- Website packs are a single page. AI drafts the main text when deployed; check it. Contact and legal details may still be placeholders. "Pages" in the brief become sections.
- Automation output is a starter stub to adapt.
- Quotes and lead scores are simple rules: review each one.
- "Orders" are accepted quotes. Invoices are printable HTML (print to PDF).
- Dashboard lists show the latest 100 rows.
- Single owner account; no password reset email (see DEPLOY.md to reset).
- Settings other than the dashboard's (site text, trader details on the public site) come from site.config.json and need a redeploy.

## New development-branch work (not yet deployed)
- Added a CEO orchestration queue: owner goals are decomposed into nine bounded workflow tasks; one queued task advances per scheduled business-cycle invocation.
- Added shared agent memory storage and orchestration task/goal tables.
- Added an AES-GCM encrypted provider-key vault. Keys are created disabled, masked in list responses, and can be deleted. Plaintext keys are not returned.
- Added tests for orchestration queue creation/advancement and provider-key encryption/disabled-by-default behaviour.
- Provider inference is deliberately not enabled yet. Exact model pricing, per-request budget enforcement and explicit approval gates must be implemented before any saved key can be used.
- The new migration (0003 and 0004) has not been applied to any remote database. The branch has not been deployed.
- These changes have not been executed in this environment; run the full test suite and verify Cloudflare D1/Worker behaviour before deployment.

- Added an owner-dashboard AI workforce page for goal submission, orchestration task visibility and provider-key management.
- Added the scheduled worker hook to advance one queued CEO task per existing business-cycle invocation.

- Added a fail-closed AI billing guard: Cloudflare AI inference does not run unless `AI_BILLING_MODE=free` is explicitly configured. This is intended to prevent accidental metered inference; leave it unset if the account's billing status is uncertain.

- Added constrained AI-generated CEO goal planning with an allow-list of existing workflow steps and deterministic fallback; no free-only AI configuration means no model call.
- Added conditional task claiming to prevent duplicate concurrent execution and pause/resume controls for goals.

- Added durable agent-to-agent handoff messages: completed specialist tasks send a bounded result to the CEO inbox; owners can review and mark messages read in the workforce dashboard.
- Added migration 0005 for the handoff inbox and automated coverage for message creation and acknowledgement.

- CEO handoffs now route each completed specialist's bounded result to the next queued specialist as well as the CEO inbox. A specialist reads only its own unread messages for the active goal; messages are acknowledged only after the specialist step returns.
- Shared memory, prior completed work and incoming handoffs are passed as bounded reference context to the proposal and customer-support drafting workflows.
- Added regression coverage for context injection and specialist handoff delivery. The goal-scoped handoff change passed GitHub Actions on both Ubuntu and Windows.
- No provider keys are enabled for inference. No paid API calls, remote migrations, production deployments or production data changes have been performed.


## Additional security hardening
- All API responses now include defensive headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, restrictive `Permissions-Policy`, and same-origin `Cross-Origin-Resource-Policy`.
- HTTPS responses also receive HSTS (`max-age=31536000`); HTTP development responses do not.
- Automated regression assertions cover these headers.
- Owner API routes, including orchestration and provider-key routes, pass through the existing bearer-session authentication middleware. Public routes remain explicitly marked open.
- This is defence-in-depth, not a substitute for production security review, rate limiting, secret configuration, or Cloudflare Access.
- Latest header changes are committed on the development branch; CI verification is pending.


## Owner authorization and default-deny policy
- Private API routes now require an authenticated session whose user role is `owner`; a non-owner session is rejected with HTTP 403.
- Migration `0006_default_deny_policy.sql` adds a £0 monthly budget, disabled provider calls, disabled external actions, and disabled production deployments.
- Every existing agent receives a permission matrix for business-data reads, internal drafts, customer contact, publishing, spending, and production deployment. All permissions are seeded disabled.
- The workforce dashboard displays the current policy and per-agent permission matrix. The endpoint is read-only; this change does not provide a way to enable permissions or spend.
- Regression tests assert owner-only access and the default-deny policy. CI verification for this change is pending.

- Specialist execution now checks both `read_business_data` and `write_internal_drafts` permissions before claiming/running a CEO task. Missing permissions block the task and report the reason to the CEO inbox.
- The owner dashboard can enable or disable only those two internal permissions. Customer contact, publishing, spending and production deployment permissions remain locked in the API until their dedicated approval/execution safeguards exist.
