import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askDetailed, providerStatus } from '../apps/api/src/ai.js';
import { createD1 } from '../scripts/d1-shim.mjs';

const makeEnv = () => ({ DB: createD1().migrate(), EXTERNAL_AI_ENABLED: '1', AI_DAILY_LIMIT: '20' });
const props = { text: { type: 'string' } };
const task = 'Return JSON with text set to ready';
const goodResponse = () => Response.json({ choices: [{ message: { content: '{"text":"ready"}' } }] });

test('production only enables commercial/free-routed providers', async () => {
  const env = Object.assign(makeEnv(), {
    AI_ENVIRONMENT: 'production',
    GROQ_API_KEY: 'groq-test',
    GEMINI_API_KEY: 'gemini-test',
    OPENROUTER_API_KEY: 'openrouter-test',
    SAMBANOVA_API_KEY: 'sambanova-test',
    COHERE_API_KEY: 'cohere-test',
    NVIDIA_NIM_API_KEY: 'nvidia-test',
  });
  const status = await providerStatus(env);
  const byId = Object.fromEntries(status.providers.map((p) => [p.id, p]));
  for (const id of ['groq', 'gemini', 'openrouter']) assert.equal(byId[id].enabled, true, id);
  for (const id of ['sambanova', 'cohere', 'nvidia_nim']) {
    assert.equal(byId[id].configured, true, id);
    assert.equal(byId[id].enabled, false, id);
    assert.equal(byId[id].evaluationOnly, true, id);
  }
});

test('all five additional provider adapters call their fixed free/evaluation endpoints', async () => {
  const originalFetch = globalThis.fetch;
  const cases = [
    { id: 'openrouter', key: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/api/v1/chat/completions', model: 'openrouter/free', preview: false },
    { id: 'sambanova', key: 'SAMBANOVA_API_KEY', url: 'https://api.sambanova.ai/v1/chat/completions', model: 'gpt-oss-120b', preview: true },
    { id: 'cohere', key: 'COHERE_API_KEY', url: 'https://api.cohere.ai/compatibility/v1/chat/completions', model: 'command-a-plus-05-2026', preview: true },
    { id: 'nvidia_nim', key: 'NVIDIA_NIM_API_KEY', url: 'https://integrate.api.nvidia.com/v1/chat/completions', model: 'meta/llama-3.3-70b-instruct', preview: true },
  ];
  try {
    for (const item of cases) {
      const env = makeEnv();
      env[item.key] = 'test-key';
      if (item.preview) {
        env.AI_ENVIRONMENT = 'preview';
        env.AI_ENABLE_EVALUATION_PROVIDERS = '1';
      } else {
        env.AI_ENVIRONMENT = 'production';
      }
      globalThis.fetch = async (url, init) => {
        assert.equal(String(url), item.url);
        const body = JSON.parse(init.body);
        assert.equal(body.model, item.model);
        assert.equal(init.headers.Authorization, 'Bearer test-key');
        if (item.id === 'openrouter') {
          assert.equal(body.provider.data_collection, 'deny');
          assert.equal(body.provider.allow_fallbacks, true);
        }
        return goodResponse();
      };
      const result = await askDetailed(env, task, {}, props);
      assert.equal(result.provider, item.id);
      assert.deepEqual(result.output, { text: 'ready' });
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenRouter rate-limit failure falls back to Cloudflare without a paid model', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const env = makeEnv();
    env.AI_ENVIRONMENT = 'production';
    env.OPENROUTER_API_KEY = 'test-key';
    env.AI = { run: async (model) => {
      assert.equal(model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
      return { response: { text: 'ready' } };
    } };
    globalThis.fetch = async () => Response.json({ error: { message: 'free tier limit' } }, { status: 429 });
    const result = await askDetailed(env, task, {}, props);
    assert.equal(result.provider, 'cloudflare');
    assert.deepEqual(result.output, { text: 'ready' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
