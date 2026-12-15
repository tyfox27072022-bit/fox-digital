import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from '../scripts/d1-shim.mjs';
import { enqueueAgentSteps, processAgentQueue, agentQueueSnapshot, createDailyBusinessReport, STEPS, SCHEDULED_STEPS } from '../apps/api/src/agents.js';

function envWithDb() {
  return { DB: createD1().migrate() };
}

test('daily business report snapshots aggregates once per UTC date and never records spend', async () => {
  const env = envWithDb();
  const first = await createDailyBusinessReport(env, '2026-12-15');
  const second = await createDailyBusinessReport(env, '2026-12-15');
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  const report = JSON.parse(second.report_json);
  assert.equal(report.date, '2026-12-15');
  assert.equal(report.marketing.spend_pence, 0);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM daily_business_reports').first()).n, 1);
});

test('marketing draft retries with the same execution key do not duplicate content, assets, or approvals', async () => {
  const env = envWithDb();
  await STEPS.marketing[1](env, 'queue:test-marketing-task');
  await STEPS.marketing[1](env, 'queue:test-marketing-task');

  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM marketing_content WHERE id='agent:queue:test-marketing-task:marketing:post'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM marketing_assets WHERE content_id='agent:queue:test-marketing-task:marketing:post'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='publish_content' AND ref_id='agent:queue:test-marketing-task:marketing:post'").first()).n, 1);
});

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
  await enqueueAgentSteps(env, ['research', 'hot_leads'], '2026-12-09T06:00:00.000Z');
  const initialSnapshot = await agentQueueSnapshot(env);
  assert.equal(initialSnapshot.counts.queued, 2);
  const dependencyRow = await env.DB.prepare("SELECT depends_on_id FROM agent_work_queue WHERE step_name='hot_leads'").first();
  const researchRow = await env.DB.prepare("SELECT id FROM agent_work_queue WHERE step_name='research'").first();
  assert.equal(dependencyRow.depends_on_id, researchRow.id);

  await env.DB.prepare("UPDATE agent_work_queue SET status='failed',last_error='test prerequisite failure' WHERE step_name='research'").run();
  const processed = await processAgentQueue(env, 'test');
  assert.equal(processed.status, 'idle');
  const finalSnapshot = await agentQueueSnapshot(env);
  assert.equal(finalSnapshot.counts.skipped, 1);
  const finalHandOffRow = await env.DB.prepare("SELECT status,last_error FROM agent_work_queue WHERE step_name='hot_leads'").first();
  assert.equal(finalHandOffRow.status, 'skipped');
  assert.match(finalHandOffRow.last_error, /prerequisite/);
});


test('scheduled invoice specialist cannot issue invoices without owner approval', async () => {
  const env = envWithDb();
  const result = await STEPS.issue_invoices[1](env);
  assert.match(result, /explicit owner approval/);
  assert.equal(SCHEDULED_STEPS.includes('issue_invoices'), false);
});

async function drain(env) {
  for (let i = 0; i < 40; i++) if ((await processAgentQueue(env, 'test')).status === 'idle') break;
  const { results } = await env.DB.prepare('SELECT step_name,status FROM agent_work_queue').all();
  return Object.fromEntries(results.map((row) => [row.step_name, row.status]));
}

for (const agent of ['sales', 'builder', 'marketing']) {
  test(`switching off the ${agent} agent does not stop the other agents`, async () => {
    const env = envWithDb();
    await env.DB.prepare('UPDATE agents SET enabled=0 WHERE code=?').bind(agent).run();
    await enqueueAgentSteps(env, SCHEDULED_STEPS, '2026-12-10T00:00:00.000Z');
    const status = await drain(env);
    const off = SCHEDULED_STEPS.filter((name) => STEPS[name][0] === agent);
    for (const name of SCHEDULED_STEPS) assert.equal(status[name], off.includes(name) ? 'skipped' : 'done', name);
  });
}

test('a failed sales step holds back only the work that depends on it', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, SCHEDULED_STEPS, '2026-12-10T00:00:00.000Z');
  await env.DB.prepare("UPDATE agent_work_queue SET status='failed' WHERE step_name='research'").run();
  const status = await drain(env);
  for (const name of ['hot_leads', 'build', 'qa', 'invoices']) assert.equal(status[name], 'skipped', name);
  for (const name of ['support', 'marketing', 'ads', 'finance']) assert.equal(status[name], 'done', name);
});


test('a stale worker cannot overwrite a task reclaimed by a newer worker', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance'], '2026-12-10T00:00:00.000Z');

  const original = STEPS.finance[1];
  let releaseFirst;
  let firstStarted;
  const firstStartedPromise = new Promise((resolve) => { firstStarted = resolve; });
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  let calls = 0;
  STEPS.finance[1] = async () => {
    calls++;
    if (calls === 1) {
      firstStarted();
      return firstGate;
    }
    return 'completed by replacement worker';
  };

  try {
    const staleWorker = processAgentQueue(env, 'worker-a');
    await firstStartedPromise;
    await env.DB.prepare("UPDATE agent_work_queue SET locked_at='2000-01-01T00:00:00.000Z' WHERE step_name='finance'").run();

    const replacementWorker = await processAgentQueue(env, 'worker-b');
    assert.equal(replacementWorker.status, 'done');
    assert.equal(replacementWorker.summary, 'completed by replacement worker');

    releaseFirst('late result from stale worker');
    const staleResult = await staleWorker;
    assert.equal(staleResult.status, 'lease_lost');

    const row = await env.DB.prepare("SELECT status,result_summary,attempts,claim_token FROM agent_work_queue WHERE step_name='finance'").first();
    assert.equal(row.status, 'done');
    assert.equal(row.result_summary, 'completed by replacement worker');
    assert.equal(row.attempts, 2);
    assert.equal(row.claim_token, null);
    assert.equal(calls, 2);
  } finally {
    STEPS.finance[1] = original;
  }
});

test('claim-token migration enforces uniqueness while allowing unclaimed rows', async () => {
  const env = envWithDb();
  const insert = (id, token) => env.DB.prepare(`
    INSERT INTO agent_work_queue
      (id,dedupe_key,step_name,agent_code,status,attempts,max_attempts,available_at,created_at,updated_at,claim_token)
    VALUES (?,?,'finance','finance','running',1,3,?,?,?,?)
  `).bind(id, `migration-test:${id}`, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', token).run();

  await insert('migration-a', 'claim-token-shared');
  await assert.rejects(() => insert('migration-b', 'claim-token-shared'), /UNIQUE constraint failed/);
  await insert('migration-b', null);
  await insert('migration-c', null);

  const rows = await env.DB.prepare("SELECT COUNT(*) AS total FROM agent_work_queue WHERE claim_token IS NULL").first();
  assert.equal(rows.total, 2);
});

test('partial pipeline selections retain dependencies between included stages', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['research', 'build', 'qa'], '2026-12-11T00:00:00.000Z');
  const rows = await env.DB.prepare("SELECT step_name,id,depends_on_id FROM agent_work_queue ORDER BY created_at").all();
  const byName = Object.fromEntries(rows.results.map((row) => [row.step_name, row]));
  assert.equal(byName.research.depends_on_id, null);
  assert.equal(byName.build.depends_on_id, byName.research.id);
  assert.equal(byName.qa.depends_on_id, byName.build.id);
});

test('pipeline steps must be unique and enqueued in dependency order', async () => {
  const env = envWithDb();
  await assert.rejects(() => enqueueAgentSteps(env, ['research', 'research'], '2026-12-11T00:00:00.000Z'), /Duplicate specialist steps/);
  await assert.rejects(() => enqueueAgentSteps(env, ['build', 'research'], '2026-12-11T00:00:00.000Z'), /dependency order/);
  assert.equal((await agentQueueSnapshot(env)).counts.queued || 0, 0);
});
