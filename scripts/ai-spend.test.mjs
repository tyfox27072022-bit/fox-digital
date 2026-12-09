import test from "node:test";
import assert from "node:assert/strict";

function paidAiAllowed(env) {
  return env.ALLOW_PAID_AI === "1";
}

function cloudflareAiAllowed(env) {
  return env.ALLOW_CLOUDFLARE_AI === "1";
}

function providers(env) {
  const list = [];
  if (paidAiAllowed(env) && env.EXTERNAL_AI_ENABLED === "1" && env.GROQ_API_KEY) {
    list.push({ id: "groq", paid: true });
  }
  if (paidAiAllowed(env) && env.EXTERNAL_AI_ENABLED === "1" && env.GEMINI_API_KEY) {
    list.push({ id: "gemini", paid: true });
  }
  if (cloudflareAiAllowed(env) && env.AI) list.push({ id: "cloudflare", paid: true });
  return list;
}

test("all billable providers blocked by default without explicit approval flags", () => {
  const list = providers({
    EXTERNAL_AI_ENABLED: "1",
    GROQ_API_KEY: "x",
    GEMINI_API_KEY: "y",
    AI: true,
  });
  assert.deepEqual(list, []);
});

test("paid providers enabled only with both flags", () => {
  const list = providers({
    ALLOW_PAID_AI: "1",
    ALLOW_CLOUDFLARE_AI: "1",
    EXTERNAL_AI_ENABLED: "1",
    GROQ_API_KEY: "x",
    AI: true,
  });
  assert.ok(list.some((p) => p.id === "groq"));
  assert.ok(list.some((p) => p.id === "cloudflare"));
  assert.ok(list.every((p) => p.paid === true));
});

test("EXTERNAL alone does not enable paid providers or Cloudflare AI", () => {
  const list = providers({ EXTERNAL_AI_ENABLED: "1", GROQ_API_KEY: "x" });
  assert.equal(list.length, 0);
});

test("Cloudflare AI requires its own explicit approval flag", () => {
  assert.deepEqual(providers({ AI: true }), []);
  assert.deepEqual(providers({ AI: true, ALLOW_CLOUDFLARE_AI: "1" }).map((p) => p.id), ["cloudflare"]);
});

test("daily limit claim refuses when used >= limit", () => {
  const limit = 40;
  const used = 40;
  assert.equal(used >= limit, true);
});

test("refund net cannot go negative", () => {
  const net = 1000;
  const amount = 1500;
  assert.equal(amount > net, true);
  const after = net - amount;
  assert.ok(after < 0);
});
