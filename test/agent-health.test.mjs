import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';

const makeEnv = () => ({ DB: createD1().migrate(), SETUP_TOKEN: 'agent-health-test-token', AUTH_PEPPER: 'test-pepper' });

async function request(env, method, path, body, cookie) {
  const response = await worker.fetch(new Request('https://api.example' + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  return { status: response.status, data: await response.json(), headers: response.headers };
}

test('agent health is owner-only and reports bounded recent task outcomes', async () => {
  const env = makeEnv();
  const setup = await request(env, 'POST', '/api/auth/setup', {
    setupToken: env.SETUP_TOKEN,
    email: 'owner@example.com',
    password: 'a sufficiently long test password',
  });
  assert.equal(setup.status, 200);
  const cookie = setup.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);

  const denied = await request(env, 'GET', '/api/agent-health');
  assert.equal(denied.status, 401);

  await env.DB.prepare("INSERT INTO agent_tasks (id,agent_code,summary,status,created_at) VALUES (?,?,?,?,?)")
    .bind('task-done', 'sales', 'Scored a lead', 'done', new Date().toISOString()).run();
  await env.DB.prepare("INSERT INTO agent_tasks (id,agent_code,summary,status,created_at) VALUES (?,?,?,?,?)")
    .bind('task-failed', 'sales', 'Step failed', 'failed', new Date().toISOString()).run();
  await env.DB.prepare("INSERT INTO agent_tasks (id,agent_code,summary,status,created_at) VALUES (?,?,?,?,?)")
    .bind('task-skipped', 'support', 'Agent disabled', 'skipped', new Date().toISOString()).run();

  const result = await request(env, 'GET', '/api/agent-health', undefined, cookie);
  assert.equal(result.status, 200);
  assert.equal(result.data.windowHours, 24);
  const sales = result.data.agents.find((agent) => agent.code === 'sales');
  assert.equal(sales.completed_24h, 1);
  assert.equal(sales.failed_24h, 1);
  const support = result.data.agents.find((agent) => agent.code === 'support');
  assert.equal(support.skipped_24h, 1);
  assert.deepEqual(result.data.recentTasks.map((task) => task.id).sort(), ['task-done', 'task-failed', 'task-skipped']);
  assert.ok(result.data.recentTasks.length <= 30);
});
