import { one, run, uid, now } from './lib.js';

const DEFAULT_DAILY_LIMIT = 40;

// An explicit zero is the owner's hard stop for provider calls. Only an
// unset/empty or invalid value falls back to the safe default.
export const dailyLimit = (env) => {
  const raw = env?.AI_DAILY_LIMIT;
  if (raw === undefined || raw === null || raw === '') return DEFAULT_DAILY_LIMIT;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_DAILY_LIMIT;
};

async function ensureDay(env, day) {
  await run(
    env,
    "INSERT OR IGNORE INTO ai_daily_quota (day, used, updated_at) VALUES (?, 0, ?)",
    day,
    now(),
  );
}

/** Current used count for reporting. */
export async function quotaUsed(env) {
  const day = new Date().toISOString().slice(0, 10);
  await ensureDay(env, day);
  const row = await one(env, 'SELECT used FROM ai_daily_quota WHERE day=?', day);
  return Number(row?.used || 0);
}

/**
 * Atomically reserve one slot: UPDATE used = used + 1 WHERE day=? AND used < limit.
 * Returns { ok, reservationId } only when a row was updated.
 * No provider call may start unless ok is true.
 */
export async function claimAiSlot(env) {
  const day = new Date().toISOString().slice(0, 10);
  const limit = dailyLimit(env);
  await ensureDay(env, day);
  const reservationId = uid();
  const result = await run(
    env,
    'UPDATE ai_daily_quota SET used = used + 1, updated_at = ? WHERE day = ? AND used < ?',
    now(),
    day,
    limit,
  );
  if (!result?.meta?.changes) {
    return { ok: false, reservationId: null };
  }
  await run(
    env,
    "INSERT INTO audit_logs (id, actor, action, detail, created_at) VALUES (?,?,?,?,?)",
    reservationId,
    'ai',
    'ai.reserve',
    `slot:${day}`,
    now(),
  );
  return { ok: true, reservationId };
}

export async function finalizeReservation(env, reservationId, providerId, model) {
  if (!reservationId) return;
  await run(
    env,
    "UPDATE audit_logs SET action=?, detail=? WHERE id=? AND actor='ai' AND action='ai.reserve'",
    'ai.call',
    `ok:${providerId}:${model}`,
    reservationId,
  );
}

export async function abandonReservation(env, reservationId, reason) {
  if (!reservationId) return;
  await run(
    env,
    "UPDATE audit_logs SET detail=? WHERE id=? AND actor='ai' AND action='ai.reserve'",
    `abandoned:${String(reason || '').slice(0, 180)}`,
    reservationId,
  );
  // Slot stays consumed for the day (fail-closed).
}
