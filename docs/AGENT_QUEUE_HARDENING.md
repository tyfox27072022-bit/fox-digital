# Agent queue hardening — implementation record

## Scope and release boundary

This change hardens the existing Fox Digital agent queue. It does not introduce a second queue and does not authorise production migrations, deployment, AI activation, paid services, external messages, payments, refunds, publishing, or customer-site deployment.

The implementation is on the draft PR branch in `apps/api/src/agents.js`, with schema change `apps/api/migrations/0022_agent_queue_claim_tokens.sql`. The public site hostname remains `https://foxdigital.pages.dev`.

## Existing queue behaviour retained

- Queue insertion continues to use the existing deduplication mechanism.
- A task is selected only when queued, available, and its dependency is satisfied.
- Claiming remains a conditional update from `queued` to `running`, so competing invocations cannot both claim the same row.
- Running leases are recovered after ten minutes.
- Attempts remain bounded by `max_attempts`; retry delay uses capped exponential backoff.
- The emergency stop is checked before processing.
- Specialist work continues through the existing task and audit infrastructure.
- Existing owner approvals remain the gate for external and financial actions.
- Production AI/provider gates and zero-quota settings are not changed by this PR.

## Implemented: stale-worker fencing

Previously, an invocation could continue running after its ten-minute lease expired. If another invocation reclaimed the same queue row, the old invocation's completion update could still match only the row ID and running status, potentially overwriting the newer attempt's state.

This PR adds a fencing token to the existing queue:

- Migration `0022_agent_queue_claim_tokens.sql` adds nullable `claim_token` and a unique partial index for non-null tokens.
- Every successful claim generates a fresh `uid()` token. In `apps/api/src/lib.js`, `uid()` delegates to `crypto.randomUUID()`.
- The claim update stores the token together with the running status and lease timestamp.
- Lease recovery clears the old token when it requeues or permanently fails an expired task.
- Done, skipped, retry, and failure updates all require the exact token as well as the row ID and `status='running'`; they clear the token when relinquishing the claim.
- If the conditional completion update changes anything other than exactly one row, the invocation returns `lease_lost` and does not overwrite the queue row.

This fences queue-state transitions. It does **not** by itself undo or prevent a side effect that a stale worker already performed before it discovered that its lease had been lost. Side-effecting steps still need their own idempotency keys/transactional guards and must retain the existing approval checks.

## Validation status

GitHub Actions run `48471061540` for commit `3af21eabeb7ebba46fa46363d68ced5157e6af9f` completed successfully:

- Ubuntu: `npm test` and `npm run build` passed.
- Windows: `npm test` and `npm run build` passed.
- Browser job: Playwright setup and `python scripts/browser-check.py` passed.

A deterministic regression test in `test/agent-queue.test.mjs` holds Worker A inside the specialist step, expires its lease, lets Worker B reclaim and complete the same queue row, then releases Worker A and verifies it returns `lease_lost` while Worker B's result remains intact. It checks that the attempt count is two and the claim token is cleared.

GitHub Actions run `48471691608` on commit `82446c919da631cfc39e950ee5c84cbcbf232742` passed all three jobs (Ubuntu tests/build, Windows tests/build, and Playwright browser check). A further migration-constraint test has since been added in commit `90237053336f02086a303e651e3c7be97422c665`; its CI run is pending. The test exercises the migration through the repository's disposable SQLite-backed D1 shim, confirms duplicate non-null claim tokens are rejected, and confirms multiple null tokens are allowed. This is not a remote Cloudflare D1 migration test.

## Remaining hardening work

1. Run the new deterministic stale-worker regression test in CI on the latest branch head; retain the existing positive completion test as the successful-token case.
2. Test the migration against a disposable D1 database and verify the unique partial index and token clearing paths.
3. Review idempotency of every step that can create or mutate data outside the queue row. A fencing token only protects queue-state writes. In particular, a stale worker can still perform an operation before it discovers lease loss; current candidates for focused review include proposal/quote creation, support-reply drafts, marketing drafts, project rebuild snapshots, and handover/invoice follow-up.
4. Review enqueue-time dependency validation for self-dependencies and cycles.
5. Confirm audit coverage for claim, lease recovery, retry, lease loss, completion, and dependency skip.
6. Verify owner approval binding to the exact action, payload, resource/tenant, expiry, and human owner identity. The current `decide()` path claims an approval row before running its effect and restores it to pending if the effect throws, but the complete approval identity/expiry binding still needs review.
7. Keep invocations bounded within Workers Free limits and check the emergency stop immediately before consequential effects.
8. Expose queue age, lease age, attempts, last error, and last successful run in the owner dashboard if not already present.

## Production safeguards

- Migration `0022` is committed but has not been applied to production.
- This PR has not been merged or deployed.
- Do not enable AI or provider bindings as part of this change.
- Do not add paid services or spend money.
- Keep `https://foxdigital.pages.dev` unchanged.
- Production rollout requires separate review and explicit approval.
