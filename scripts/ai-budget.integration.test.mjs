import test from "node:test";
import assert from "node:assert/strict";

/**
 * Mirrors apps/api/src/ai-quota.js:
 * UPDATE ai_daily_quota SET used = used + 1 WHERE day=? AND used < limit
 * Success only when the conditional update applies (meta.changes).
 */
function makeQuotaEnv(limit = 3) {
  const quota = new Map();
  const logs = [];
  return {
    AI_DAILY_LIMIT: String(limit),
    quota,
    logs,
    async claimAiSlot() {
      const day = new Date().toISOString().slice(0, 10);
      const lim = Number(this.AI_DAILY_LIMIT) || 40;
      if (!quota.has(day)) quota.set(day, 0);
      const used = quota.get(day);
      // Conditional update: only if used < limit
      if (!(used < lim)) return { ok: false, reservationId: null, changes: 0 };
      quota.set(day, used + 1);
      const reservationId = crypto.randomUUID();
      logs.push({ id: reservationId, action: "ai.reserve", day });
      return { ok: true, reservationId, changes: 1 };
    },
    used() {
      const day = new Date().toISOString().slice(0, 10);
      return quota.get(day) || 0;
    },
  };
}

test("conditional UPDATE cannot exceed daily limit", async () => {
  const env = makeQuotaEnv(2);
  const a = await env.claimAiSlot();
  const b = await env.claimAiSlot();
  const c = await env.claimAiSlot();
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(c.ok, false);
  assert.equal(env.used(), 2);
});

test("sequential burst never exceeds limit", async () => {
  const env = makeQuotaEnv(10);
  let ok = 0;
  for (let i = 0; i < 50; i++) {
    if ((await env.claimAiSlot()).ok) ok++;
  }
  assert.equal(ok, 10);
  assert.equal(env.used(), 10);
});

test("interleaved concurrent claims still respect limit", async () => {
  const env = makeQuotaEnv(5);
  const results = await Promise.all(Array.from({ length: 20 }, () => env.claimAiSlot()));
  assert.equal(results.filter((r) => r.ok).length, 5);
  assert.equal(env.used(), 5);
});
