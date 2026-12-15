import { all, one, q, run, uid, now, auditStmt } from './lib.js';

const ALERTS = {
  api_error: 'An API request failed unexpectedly. Check Cloudflare Workers Issues and logs.',
  database_error: 'A database operation failed. Check D1 status, Workers Issues and logs.',
  scheduled_job: 'A scheduled business job failed. Check Workers Issues and the scheduled event logs.',
  queue_failure: 'A business task exhausted its retries or its final lease expired. Review the durable queue.',
  auth_anomaly: 'Repeated owner sign-in failures or authentication rate limits were detected.',
  integration_failure: 'A connected external integration returned an error. Check its permissions and connection health.',
};

export async function recordOperationalAlert(env, category) {
  const summary = ALERTS[category];
  if (!summary || !env?.DB) return false;
  const timestamp = now();
  const cooldownBefore = new Date(Date.now() - 5 * 60_000).toISOString();
  try {
    await run(env, `INSERT INTO operational_alerts
      (id,dedupe_key,category,summary,occurrences,status,first_seen,last_seen)
      VALUES (?,?,?, ?,1,'open',?,?)
      ON CONFLICT(dedupe_key) DO UPDATE SET
        occurrences=operational_alerts.occurrences+1,last_seen=excluded.last_seen,
        status='open',resolved_at=NULL
      WHERE operational_alerts.status='resolved' OR operational_alerts.last_seen<=?`,
    uid(), category, category, summary, timestamp, timestamp, cooldownBefore);
    return true;
  } catch {
    // The database may be the source of the failure; never mask the original error.
    return false;
  }
}

export async function listOperationalAlerts(env) {
  const [alerts, counts] = await Promise.all([
    all(env, `SELECT id,category,summary,occurrences,status,first_seen,last_seen,resolved_at
      FROM operational_alerts ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END,last_seen DESC LIMIT 100`),
    one(env, "SELECT SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) AS open,COUNT(*) AS total FROM operational_alerts"),
  ]);
  return { alerts, counts };
}

export async function resolveOperationalAlert(env, id) {
  const resolvedAt = now();
  const result = await run(env, "UPDATE operational_alerts SET status='resolved',resolved_at=? WHERE id=? AND status='open'", resolvedAt, id);
  if (!result.meta.changes) return false;
  await env.DB.batch([auditStmt(env, 'owner', 'operations.alert.resolved', id)]);
  return true;
}
