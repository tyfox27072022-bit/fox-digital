# Agent queue hardening — implementation record

## Scope

This document records a targeted hardening pass for the existing Fox Digital queue. It is not a replacement queue and does not authorise production changes, AI activation, paid services, external messages, payments, refunds, publishing, or deployment.

The current implementation lives in `apps/api/src/agents.js` and uses `agent_work_queue`, `agent_tasks`, `agents`, `audit_logs`, and `approvals`. Migration `0021_agent_queue_dependencies.sql` adds `depends_on_id`.

## Existing behaviour confirmed from main

- Queue insertion is deduplicated with `dedupe_key` and `INSERT OR IGNORE`.
- A task is selected only when queued, available, and its dependency is done (or a skipped dependency without an error).
- Claiming uses a conditional update: `WHERE id=? AND status='queued'`.
- Running leases are recovered after ten minutes.
- Attempts are bounded by `max_attempts`; retry delay uses capped exponential backoff.
- The emergency stop is checked before processing.
- Each specialist step is recorded in `agent_tasks` and `audit_logs`.
- External and financial effects are represented by owner approvals in the existing workflow.
- AI inference remains disabled by production flags and zero daily quota.

## High-priority concurrency issue: stale worker completion

The current lease recovery changes an expired row from `running` back to `queued`, and a later invocation may claim it. However, the original invocation can still finish after its lease expired. Its completion update currently matches only `id` and `status='running'`. If another invocation has reclaimed the same row, the stale invocation can mark the newer invocation's task as done, skipped, or queued.

A timestamp-only lease check is not sufficient unless completion proves that it still owns the exact claim. Use a fencing token.

### Required migration

Add a nullable random claim token to the existing queue table; do not create a second queue:

```sql
ALTER TABLE agent_work_queue ADD COLUMN claim_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_queue_claim_token
  ON agent_work_queue(claim_token)
  WHERE claim_token IS NOT NULL;
```

### Required claim protocol

1. Generate a cryptographically random token for each claim (for example `uid()`).
2. In the conditional claim update, set `status='running'`, increment attempts, set `locked_at`, and set `claim_token=?`.
3. Check `meta.changes === 1`; otherwise do not execute the task.
4. Lease recovery must clear `claim_token` when requeuing or permanently failing an expired task.
5. Every completion, retry, skip, and failure update must include both `id=?` and `claim_token=?` and `status='running'`.
6. A completion update with zero changed rows means the worker lost its lease. It must not modify the queue row or report ownership of the result.
7. A new claim always receives a different token. Never reuse a token across attempts.

### Expected code shape

```js
const claimToken = uid();
const claim = await run(env, `UPDATE agent_work_queue
  SET status='running', attempts=attempts+1, locked_at=?, claim_token=?, updated_at=?
  WHERE id=? AND status='queued' AND available_at <= ?`,
  claimedAt, claimToken, claimedAt, candidate.id, claimedAt);

if (claim.meta.changes !== 1) {
  return { status: 'busy', summary: 'Another invocation claimed the next task' };
}

// After execution:
const completion = await run(env, `UPDATE agent_work_queue
  SET status='done', locked_at=NULL, claim_token=NULL,
      result_summary=?, last_error=NULL, updated_at=?
  WHERE id=? AND status='running' AND claim_token=?`,
  result.summary, finishedAt, candidate.id, claimToken);

if (completion.meta.changes !== 1) {
  return { status: 'lease_lost', summary: 'Task finished after its lease was reclaimed' };
}
```

Apply the same fencing predicate to the skipped and retry/failure branches. In the retry branch, clear the token while moving back to `queued`.

## Other hardening requirements

- Keep the existing `agent_work_queue`; do not add a parallel orchestration queue.
- Validate the dependency graph at enqueue time. Reject self-dependencies and cycles.
- Preserve the existing dedupe key semantics so repeated cron deliveries do not create duplicate work.
- Make all step effects idempotent. Queue idempotency alone does not prevent duplicate side effects if a worker crashes after an effect but before recording completion.
- Record claim, lease recovery, retry, lease-lost, completion, and dependency-skip events in the audit trail.
- Keep each invocation within the Workers Free D1 query budget. Avoid unbounded loops and large batch sizes.
- Keep the emergency stop check before claiming and immediately before any externally consequential effect.
- Do not let an agent approve its own approval record. Approval must be tied to the exact action and payload, tenant/resource, expiry, and a human owner identity.
- AI provider calls must remain behind the existing provider gates and a quota reservation performed atomically before inference.
- The owner dashboard should expose queue age, lease age, attempt count, last error, and last successful run.

## Acceptance tests

1. Two concurrent claims for one queued task: exactly one claim succeeds.
2. Worker A's lease expires; Worker B reclaims the task; Worker A completes late: A's update changes zero rows and cannot overwrite B.
3. Worker B completes with its own token: exactly one row changes to done.
4. Expired final attempt: row becomes failed and claim token is cleared.
5. Retryable failure: row returns to queued, token is cleared, and backoff is applied.
6. Duplicate cron event: existing dedupe key prevents a second queue row.
7. Dependency failure: dependent work is skipped and unrelated work still runs.
8. Emergency stop: no new task is claimed or external effect started.
9. AI daily limit zero: no provider binding is called.
10. External or financial action without a valid owner approval: denied.

## Release boundary

This is a code-review finding and implementation specification only. The migration and source changes must be implemented, tested locally and in CI, reviewed, and separately approved before production migration or deployment. Keep `https://foxdigital.pages.dev` unchanged and leave all AI/provider flags disabled.
