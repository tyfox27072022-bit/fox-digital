import test from "node:test";
import assert from "node:assert/strict";
import { askDetailed, providers, paidAiAllowed, cloudflareAiAllowed, dailyLimit, DEFAULT_MODEL } from "../apps/api/src/ai.js";

function makeQuotaEnv({ limit = 3, failFinalize = false } = {}) {
  const quota = new Map();
  const logs = new Map();
  const env = {
    AI_DAILY_LIMIT: String(limit),
    ALLOW_PAID_AI: "1",
    EXTERNAL_AI_ENABLED: "1",
    GROQ_API_KEY: "groq-test",
    GEMINI_API_KEY: "gemini-test",
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                if (sql.includes("ai_enabled")) return { value: "1" };
                if (sql.includes("emergency_stop")) return { value: "0" };
                throw new Error("Unexpected query: " + sql);
              },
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
                  logs.set(id, { id, actor, action, detail, createdAt });
                  return { meta: { changes: 1 } };
                }
                if (sql.startsWith("UPDATE audit_logs SET action")) {
                  if (failFinalize) throw new Error("audit database unavailable");
                  const [action, detail, id] = args;
                  const row = logs.get(id);
                  if (row?.actor === "ai" && row.action === "ai.reserve") {
                    Object.assign(row, { action, detail });
                    return { meta: { changes: 1 } };
                  }
                  return { meta: { changes: 0 } };
                }
                if (sql.startsWith("UPDATE audit_logs SET detail")) {
                  const [detail, id] = args;
                  const row = logs.get(id);
                  if (row?.actor === "ai" && row.action === "ai.reserve") {
                    row.detail = detail;
                    return { meta: { changes: 1 } };
                  }
                  return { meta: { changes: 0 } };
                }
                throw new Error("Unexpected SQL: " + sql);
              },
            };
          },
        };
      },
    },
  };
  return { env, quota, logs };
}

test("actual router blocks every billable provider by default", () => {
  const list = providers({
    EXTERNAL_AI_ENABLED: "1",
    GROQ_API_KEY: "groq-test",
    GEMINI_API_KEY: "gemini-test",
    AI: { run() {} },
  });
  assert.deepEqual(list, []);
  assert.equal(paidAiAllowed({}), false);
  assert.equal(cloudflareAiAllowed({}), false);
});

test("external provider keys require both explicit approval flags", () => {
  assert.deepEqual(
    providers({ EXTERNAL_AI_ENABLED: "1", GROQ_API_KEY: "test" }),
    [],
  );
  const list = providers({
    ALLOW_PAID_AI: "1",
    EXTERNAL_AI_ENABLED: "1",
    GROQ_API_KEY: "test",
    GEMINI_API_KEY: "test",
    AI: { run() {} },
  });
  assert.deepEqual(list.map((p) => p.id), ["groq", "gemini"]);
  assert.ok(list.every((p) => p.paid === true));
});

test("Cloudflare AI has its own explicit approval gate", () => {
  const ai = { run() {} };
  assert.deepEqual(providers({ AI: ai }), []);
  assert.deepEqual(
    providers({ AI: ai, ALLOW_CLOUDFLARE_AI: "1" }).map((p) => p.id),
    ["cloudflare"],
  );
  assert.deepEqual(
    providers({ AI: ai, ALLOW_PAID_AI: "1" }).map((p) => p.id),
    [],
  );
});

test("no configured provider returns before attempting an AI quota reservation", async () => {
  const statements = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                statements.push({ sql, args, kind: "first" });
                if (sql.includes("ai_enabled")) return { value: "1" };
                if (sql.includes("emergency_stop")) return { value: "0" };
                throw new Error("Unexpected query: " + sql);
              },
              async run() {
                statements.push({ sql, args, kind: "run" });
                throw new Error("Quota must not be reserved without a provider");
              },
            };
          },
        };
      },
    },
  };
  const result = await askDetailed(env, "test", {}, { text: { type: "string" } });
  assert.equal(result.output, null);
  assert.match(result.reason, /No AI provider is enabled/);
  assert.equal(statements.length, 2);
  assert.ok(statements.every((s) => s.kind === "first"));
});

test("each fallback provider attempt reserves a separate quota slot", async () => {
  const { env, quota, logs } = makeQuotaEnv({ limit: 2 });
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes("api.groq.com")) {
      return {
        ok: false,
        status: 429,
        async json() { return { error: { message: "rate limited" } }; },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { candidates: [{ content: { parts: [{ text: '{"text":"ok"}' }] } }] };
      },
    };
  };
  try {
    const result = await askDetailed(env, "test", {}, { text: { type: "string" } });
    assert.equal(result.provider, "gemini");
    assert.deepEqual(result.output, { text: "ok" });
    assert.equal(calls.length, 2);
    assert.equal(quota.get(new Date().toISOString().slice(0, 10)), 2);
    const rows = [...logs.values()];
    assert.equal(rows.length, 2);
    assert.match(rows[0].detail, /^abandoned:/);
    assert.equal(rows[1].action, "ai.call");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a successful provider is never retried if its audit finalization fails", async () => {
  const { env, quota } = makeQuotaEnv({ limit: 2, failFinalize: true });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: '{"text":"ok"}' } }] };
      },
    };
  };
  try {
    const result = await askDetailed(env, "test", {}, { text: { type: "string" } });
    assert.equal(result.provider, "groq");
    assert.deepEqual(result.output, { text: "ok" });
    assert.equal(calls, 1);
    assert.equal(quota.get(new Date().toISOString().slice(0, 10)), 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("an explicit zero daily limit disables every provider call", async () => {
  const { env, quota } = makeQuotaEnv({ limit: 0 });
  assert.equal(dailyLimit(env), 0);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("Provider must not be called when the limit is zero");
  };
  try {
    const result = await askDetailed(env, "test", {}, { text: { type: "string" } });
    assert.equal(result.output, null);
    assert.match(result.reason, /daily AI provider-call limit/);
    assert.equal(calls, 0);
    assert.equal(quota.get(new Date().toISOString().slice(0, 10)), 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("default Cloudflare AI model is the lower-neuron 8B option", () => {
  assert.equal(DEFAULT_MODEL, '@cf/meta/llama-3.1-8b-instruct-fp8-fast');
});

test("unset, empty and invalid daily limits fail closed while explicit limits remain valid", () => {
  assert.equal(dailyLimit({}), 0);
  assert.equal(dailyLimit({ AI_DAILY_LIMIT: "" }), 0);
  assert.equal(dailyLimit({ AI_DAILY_LIMIT: "not-a-number" }), 0);
  assert.equal(dailyLimit({ AI_DAILY_LIMIT: "40" }), 40);
  assert.equal(dailyLimit({ AI_DAILY_LIMIT: "0" }), 0);
});
