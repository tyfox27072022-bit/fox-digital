import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { recordOperationalAlert } from '../apps/api/src/ops-alerts.js';
import { createD1 } from '../scripts/d1-shim.mjs';

const makeEnv = () => ({ DB: createD1().migrate(), SETUP_TOKEN: 'operations-alerts-test-token', AUTH_PEPPER: 'test-pepper' });

async function request(env, method, path, body, cookie) {
  const response = await worker.fetch(new Request('https://api.example' + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  return { status: response.status, data: await response.json(), headers: response.headers };
}

async function ownerCookie(env) {
  const setup = await request(env, 'POST', '/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'a sufficiently long test password',
  });
  assert.equal(setup.status, 200);
  return setup.headers.get('set-cookie')?.split(';')[0];
}

test('operational alerts are owner-only, deduplicated and resolvable', async () => {
  const env = makeEnv();
  assert.equal((await request(env, 'GET', '/api/operational-alerts')).status, 401);
  const cookie = await ownerCookie(env);

  await recordOperationalAlert(env, 'queue_failure');
  await recordOperationalAlert(env, 'queue_failure');
  let result = await request(env, 'GET', '/api/operational-alerts', undefined, cookie);
  assert.equal(result.status, 200);
  assert.equal(result.data.counts.open, 1);
  assert.equal(result.data.alerts.length, 1);
  assert.equal(result.data.alerts[0].occurrences, 1, 'repeated failures inside the cooldown do not write/notify repeatedly');

  await env.DB.prepare("UPDATE operational_alerts SET last_seen=? WHERE category='queue_failure'")
    .bind(new Date(Date.now() - 6 * 60_000).toISOString()).run();
  await recordOperationalAlert(env, 'queue_failure');
  result = await request(env, 'GET', '/api/operational-alerts', undefined, cookie);
  assert.equal(result.data.alerts[0].occurrences, 2);

  const id = result.data.alerts[0].id;
  assert.equal((await request(env, 'POST', `/api/operational-alerts/${id}/resolve`, {}, cookie)).status, 200);
  result = await request(env, 'GET', '/api/operational-alerts', undefined, cookie);
  assert.equal(result.data.counts.open, 0);
  assert.equal(result.data.alerts[0].status, 'resolved');
});

test('repeated owner password failures create a sanitized auth alert at lockout', async () => {
  const env = makeEnv();
  await ownerCookie(env);
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await request(env, 'POST', '/api/auth/login', { email: 'owner@example.com', password: 'wrong password' });
    assert.equal(result.status, 401);
  }
  const result = await request(env, 'GET', '/api/operational-alerts');
  // Owner auth is required; the anomaly itself was recorded without exposing the address.
  assert.equal(result.status, 401);
  const rows = await env.DB.prepare('SELECT category,summary FROM operational_alerts').all();
  assert.equal(rows.results.length, 1);
  assert.equal(rows.results[0].category, 'auth_anomaly');
  assert.doesNotMatch(rows.results[0].summary, /owner@example\.com/);
});

test('unexpected D1 errors and failed scheduled invocations are retained for the owner', async () => {
  const env = makeEnv();
  const cookie = await ownerCookie(env);
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => String(sql).includes('SELECT * FROM agents ORDER BY name')
    ? { bind: () => ({ all: async () => { throw new Error('D1 database unavailable'); } }) }
    : prepare(sql);
  assert.equal((await request(env, 'GET', '/api/overview', undefined, cookie)).status, 500);
  let result = await request(env, 'GET', '/api/operational-alerts', undefined, cookie);
  assert.equal(result.data.alerts[0].category, 'database_error');

  let scheduled;
  worker.scheduled({ scheduledTime: Number.NaN }, env, { waitUntil: (promise) => { scheduled = promise; } });
  await assert.rejects(scheduled, /Invalid time value/);
  result = await request(env, 'GET', '/api/operational-alerts', undefined, cookie);
  assert.ok(result.data.alerts.some((alert) => alert.category === 'scheduled_job'));
});

test('Google API errors create a generic integration alert without leaking provider details', async () => {
  const env = makeEnv();
  const cookie = await ownerCookie(env);
  const failed = await request(env, 'POST', '/api/marketing/google/search-console', {}, cookie);
  assert.equal(failed.status, 409);
  const result = await request(env, 'GET', '/api/operational-alerts', undefined, cookie);
  assert.equal(result.data.alerts[0].category, 'integration_failure');
  assert.doesNotMatch(result.data.alerts[0].summary, /token|secret|client/i);
});
