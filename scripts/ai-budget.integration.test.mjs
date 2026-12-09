import test from "node:test";
import assert from "node:assert/strict";
import {
  dailyLimit,
  claimAiSlot,
  finalizeReservation,
  abandonReservation,
} from "../apps/api/src/ai-quota.js";

function makeD1(limit = 3) {
  const quota = new Map();
  const audit = new Map();
  const env = {
    AI_DAILY_LIMIT: String(limit),
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                if (sql.startsWith("INSERT OR IGNORE INTO ai_daily_quota")) {
                  const [day] = args;
                  if (!quota.has(day)) quota.set(day, 0);
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith("UPDATE ai_daily_quota SET used = used + 1")) {
                  const [, day, max] = args;
                  const used = quota.get(day) || 0;
                  if (used >= max) return { meta: { changes: 0 } };
                  quota.set(day, used + 1);
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith("INSERT INTO audit_logs")) {
                  const [id, actor, action, detail, createdAt] = args;
                  audit.set(id, { id, actor, action, detail, createdAt });
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith("UPDATE audit_logs SET action")) {
                  const [action, detail, id] = args;
                  const row = audit.get(id);
                  if (row?.actor === "ai" && row.action === "ai.reserve") {
                    Object.assign(row, { action, detail });
                    return { meta: { changes: 1 } };
                  }
                  return { meta: { changes: 0 } };
                }
                if (sql.startsWith("UPDATE audit_logs SET detail")) {
                  const [detail, id] = args;
                  const row = audit.get(id);
                  if (row?.actor === "ai" && row.action === "ai.reserve") {
                    row.detail = detail;
                    return { meta: { changes: 1 } };
                  }
                  return { meta: { changes: 0 } };
                }
                throw new Error("Unexpected SQL: " + sql);
              },
              async first() {
                throw new Error("Unexpected first(): " + sql);
              },
            };
          },
        };
      },
    },
  };
  return { env, quota, audit };
}

test("daily limit uses configured cap", () => {
  assert.equal(dailyLimit({ AI_DAILY_LIMIT: "7" }), 7);
  assert.equal(dailyLimit({ AI_DAILY_LIMIT: "0" }), 40);
});

test("actual quota module never reserves more than its daily cap under concurrent claims", async () => {
  const { env, quota, audit } = makeD1(5);
  const results = await Promise.all(Array.from({ length: 30 }, () => claimAiSlot(env)));
  assert.equal(results.filter((r) => r.ok).length, 5);
  const day = new Date().toISOString().slice(0, 10);
  assert.equal(quota.get(day), 5);
  assert.equal(audit.size, 5);
});

test("actual quota reservation is finalized with provider details", async () => {
  const { env, audit } = makeD1(1);
  const claim = await claimAiSlot(env);
  assert.equal(claim.ok, true);
  await finalizeReservation(env, claim.reservationId, "groq", "test-model");
  assert.equal(audit.get(claim.reservationId).action, "ai.call");
  assert.equal(audit.get(claim.reservationId).detail, "ok:groq:test-model");
});

test("failed provider reservation is recorded as abandoned and stays consumed", async () => {
  const { env, audit, quota } = makeD1(1);
  const claim = await claimAiSlot(env);
  await abandonReservation(env, claim.reservationId, "provider unavailable");
  assert.match(audit.get(claim.reservationId).detail, /^abandoned:/);
  const second = await claimAiSlot(env);
  assert.equal(second.ok, false);
  const day = new Date().toISOString().slice(0, 10);
  assert.equal(quota.get(day), 1);
});
