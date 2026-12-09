import test from "node:test";
import assert from "node:assert/strict";
import { askDetailed, providers, paidAiAllowed, cloudflareAiAllowed } from "../apps/api/src/ai.js";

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
