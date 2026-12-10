import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from '../scripts/d1-shim.mjs';
import { enqueueAgentSteps, processAgentQueue, agentQueueSnapshot, STEPS, SCHEDULED_STEPS } from '../apps/api/src/agents.js';

function envWithDb() {
  return { DB: createD1().migrate() };
}

test('scheduled specialist work is durably queued once per cron occurrence', async () => {
  const env = envWithDb();
  const scheduledAt = '2026-12-09T00:00:00.000Z';
  await enqueueAgentSteps(env, ['finance', 'marketing'], scheduledAt);
  await enqueueAgentSteps(env, ['finance', 'marketing'], scheduledAt);
  const snapshot = await agentQueueSnapshot(env);
  assert.equal(snapshot.counts.queued, 2);
  assert.deepEqual(snapshot.recent.map((task) => task.step_name).sort(), ['finance', 'marketing']);
});

test('queue respects emergency stop and executes queued deterministic work after release', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance'], '2026-12-09T00:00:00.000Z');
  await env.DB.prepare("UPDATE settings SET value='1' WHERE key='emergency_stop'").run();

  const paused = await processAgentQueue(env, 'test');
  assert.equal(paused.status, 'paused');
  let snapshot = await agentQueueSnapshot(env);
  assert.equal(snapshot.counts.queued, 1);
  assert.equal(snapshot.counts.running || 0, 0);

  await env.DB.prepare("UPDATE settings SET value='0' WHERE key='emergency_stop'").run();
  const processed = await processAgentQueue(env, 'test');
  assert.equal(processed.step, 'finance');
  assert.equal(processed.status, 'done');
  snapshot = await agentQueueSnapshot(env);
  assert.equal(snapshot.counts.done, 1);
  assert.equal(snapshot.counts.queued || 0, 0);
});

test('queue only accepts registered specialist steps', async () => {
  const env = envWithDb();
  await assert.rejects(() => enqueueAgentSteps(env, ['not-a-real-agent-step'], '2026-12-09T00:00:00.000Z'), /Unknown step/);
});

test('specialist hand-offs wait for their prerequisite and skip when it fails', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance', 'marketing'], '2026-12-09T06:00:00.000Z');
  const initialSnapshot = await agentQueueSnapshot(env);
  assert.equal(initialSnapshot.counts.queued, 2);
  const dependencyRow = await env.DB.prepare("SELECT depends_on_id FROM agent_work_queue WHERE step_name='marketing'").first();
  const financeRow = await env.DB.prepare("SELECT id FROM agent_work_queue WHERE step_name='finance'").first();
  assert.equal(dependencyRow.depends_on_id, financeRow.id);

  await env.DB.prepare("UPDATE agent_work_queue SET status='failed',last_error='test prerequisite failure' WHERE step_name='finance'").run();
  const processed = await processAgentQueue(env, 'test');
  assert.equal(processed.status, 'idle');
  const finalSnapshot = await agentQueueSnapshot(env);
  assert.equal(finalSnapshot.counts.skipped, 1);
  const finalMarketingRow = await env.DB.prepare("SELECT status,last_error FROM agent_work_queue WHERE step_name='marketing'").first();
  assert.equal(finalMarketingRow.status, 'skipped');
  assert.match(finalMarketingRow.last_error, /prerequisite/);
});


test('scheduled invoice specialist cannot issue invoices without owner approval', async () => {
  const env = envWithDb();
  const result = await STEPS.issue_invoices[1](env);
  assert.match(result, /explicit owner approval/);
  assert.equal(SCHEDULED_STEPS.includes('issue_invoices'), false);
});
