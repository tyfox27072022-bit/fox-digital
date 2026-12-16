import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1 } from '../scripts/d1-shim.mjs';
import { enqueueAgentSteps, processAgentQueue, agentQueueSnapshot, createDailyBusinessReport, draftInvoice, buildProject, qaProject, STEPS, SCHEDULED_STEPS } from '../apps/api/src/agents.js';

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

  const draft = await env.DB.prepare("SELECT id FROM marketing_content WHERE agent_dedupe_key='content:post:queue:test-marketing-task'").first();
  assert.ok(draft?.id);
  assert.match(draft.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal((await env.DB.prepare('SELECT status FROM marketing_content WHERE id=?').bind(draft.id).first()).status, 'draft');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM marketing_assets WHERE content_id=?').bind(draft.id).first()).n, 1);
  assert.equal((await env.DB.prepare('SELECT id FROM marketing_assets WHERE content_id=?').bind(draft.id).first()).id, `${draft.id}-asset`);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='publish_content' AND ref_id=?").bind(draft.id).first()).n, 1);
});

test('support reply retries create one draft message and one owner approval', async () => {
  const env = envWithDb();
  await env.DB.prepare(`INSERT INTO leads (id,business_name,contact_name,email,service_type,intake,created_at,updated_at)
    VALUES ('lead-support-retry','Support test business','Alex','alex@example.com','website','{}',datetime('now'),datetime('now'))`).run();
  await env.DB.prepare(`INSERT INTO conversations (id,lead_id,subject,status,created_at)
    VALUES ('conversation-support-retry','lead-support-retry','Website enquiry','open',datetime('now'))`).run();

  await Promise.all([STEPS.support[1](env), STEPS.support[1](env)]);

  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id='conversation-support-retry' AND direction='out'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT status FROM messages WHERE conversation_id='conversation-support-retry' AND direction='out'").first()).status, 'draft');
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='external_message' AND ref_id='agent-support-conversation-support-retry' AND status='pending'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT agent_dedupe_key FROM messages WHERE conversation_id='conversation-support-retry' AND direction='out'").first()).agent_dedupe_key, 'support-reply:conversation-support-retry');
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

test('running queue rows with a missing lease timestamp are recovered safely', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance'], '2026-12-09T00:00:00.000Z');
  await env.DB.prepare("UPDATE agent_work_queue SET status='running',attempts=1,locked_at=NULL,claim_token='orphaned-lease' WHERE step_name='finance'").run();

  const result = await processAgentQueue(env, 'recovery-test');
  assert.equal(result.status, 'idle');
  const row = await env.DB.prepare("SELECT status,locked_at,claim_token,available_at FROM agent_work_queue WHERE step_name='finance'").first();
  assert.equal(row.status, 'queued');
  assert.equal(row.locked_at, null);
  assert.equal(row.claim_token, null);
  assert.ok(Date.parse(row.available_at) > Date.now());
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM operational_alerts WHERE category='queue_failure' AND status='open'").first()).n, 1);
});

test('an expired final-attempt lease fails permanently and skips dependent work', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['research', 'hot_leads'], '2026-12-09T00:00:00.000Z');
  await env.DB.prepare("UPDATE agent_work_queue SET status='running',attempts=max_attempts,locked_at='2000-01-01T00:00:00.000Z',claim_token='expired-final-lease' WHERE step_name='research'").run();

  const result = await processAgentQueue(env, 'recovery-test');
  assert.equal(result.status, 'idle');
  const research = await env.DB.prepare("SELECT status,last_error,claim_token FROM agent_work_queue WHERE step_name='research'").first();
  const handoff = await env.DB.prepare("SELECT status,last_error FROM agent_work_queue WHERE step_name='hot_leads'").first();
  assert.equal(research.status, 'failed');
  assert.match(research.last_error, /final attempt/);
  assert.equal(research.claim_token, null);
  assert.equal(handoff.status, 'skipped');
  assert.match(handoff.last_error, /prerequisite/);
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

test('pipeline dependencies follow specialist order even when the requested steps are unordered or partial', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['invoices', 'finance', 'qa', 'support', 'build', 'research'], '2026-12-10T06:00:00.000Z');
  const { results } = await env.DB.prepare('SELECT id,step_name,depends_on_id FROM agent_work_queue').all();
  const byName = Object.fromEntries(results.map((row) => [row.step_name, row]));
  assert.equal(byName.research.depends_on_id, null);
  assert.equal(byName.build.depends_on_id, byName.research.id);
  assert.equal(byName.qa.depends_on_id, byName.build.id);
  assert.equal(byName.invoices.depends_on_id, byName.qa.id);
  assert.equal(byName.support.depends_on_id, null);
  assert.equal(byName.finance.depends_on_id, null);
});

test('dependency cycles fail visibly instead of leaving queued work stuck forever', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance', 'marketing'], '2026-12-10T06:00:00.000Z');
  const ids = await env.DB.prepare('SELECT id FROM agent_work_queue ORDER BY step_name').all();
  await env.DB.prepare('UPDATE agent_work_queue SET depends_on_id=? WHERE id=?').bind(ids.results[1].id, ids.results[0].id).run();
  await env.DB.prepare('UPDATE agent_work_queue SET depends_on_id=? WHERE id=?').bind(ids.results[0].id, ids.results[1].id).run();

  const result = await processAgentQueue(env, 'test');
  assert.equal(result.status, 'cycle_detected');
  const snapshot = await agentQueueSnapshot(env);
  assert.equal(snapshot.counts.failed, 2);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM operational_alerts WHERE category='queue_failure' AND status='open'").first()).n, 1);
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

    const recovered = await processAgentQueue(env, 'worker-b');
    assert.equal(recovered.status, 'idle', 'expired leases wait through exponential backoff before retry');
    const available = await env.DB.prepare('SELECT available_at FROM agent_work_queue WHERE step_name=\'finance\'').first();
    assert.ok(Date.parse(available.available_at) > Date.now());
    await env.DB.prepare("UPDATE agent_work_queue SET available_at='2000-01-01T00:00:00.000Z' WHERE step_name='finance'").run();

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

test('successful queue work replays its recorded result after the queue acknowledgement is lost', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance'], '2026-12-10T06:00:00.000Z');
  const original = STEPS.finance[1];
  let calls = 0;
  STEPS.finance[1] = async () => { calls++; return 'completed once'; };
  try {
    const first = await processAgentQueue(env, 'test');
    assert.equal(first.status, 'done');
    await env.DB.prepare("UPDATE agent_work_queue SET status='queued',available_at='2000-01-01T00:00:00.000Z',locked_at=NULL,claim_token=NULL WHERE step_name='finance'").run();
    const replay = await processAgentQueue(env, 'test');
    assert.equal(replay.status, 'done');
    assert.equal(replay.replayed, true);
    assert.equal(calls, 1);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_task_completions').first()).n, 1);
  } finally { STEPS.finance[1] = original; }
});

test('specialist retries use exponential backoff and stop at the configured attempt limit', async () => {
  const env = envWithDb();
  await enqueueAgentSteps(env, ['finance'], '2026-12-10T06:00:00.000Z');
  const original = STEPS.finance[1];
  STEPS.finance[1] = async () => { throw new Error('transient test failure'); };
  try {
    const first = await processAgentQueue(env, 'test');
    assert.equal(first.status, 'failed');
    let row = await env.DB.prepare('SELECT status,attempts,max_attempts,available_at FROM agent_work_queue').first();
    assert.equal(row.status, 'queued');
    assert.equal(row.attempts, 1);
    assert.ok(Date.parse(row.available_at) - Date.now() >= 45_000);

    for (let attempt = 2; attempt <= 3; attempt++) {
      await env.DB.prepare("UPDATE agent_work_queue SET available_at='2000-01-01T00:00:00.000Z'").run();
      await processAgentQueue(env, 'test');
      row = await env.DB.prepare('SELECT status,attempts,max_attempts FROM agent_work_queue').first();
      assert.equal(row.attempts, attempt);
      assert.equal(row.status, attempt === 3 ? 'failed' : 'queued');
    }
    assert.equal((await processAgentQueue(env, 'test')).status, 'idle');
  } finally { STEPS.finance[1] = original; }
});

test('research queue replays cannot create a second active quote for a lead', async () => {
  const env = envWithDb();
  await env.DB.prepare(`INSERT INTO leads (id,business_name,contact_name,email,service_type,intake,created_at,updated_at)
    VALUES ('lead-idempotent','Test business','Sam','sam@example.com','website',?,datetime('now'),datetime('now'))`)
    .bind(JSON.stringify({ goals: 'A website with information and contact enquiries', pages: 'Home, About, Contact', budget: '350-plus' })).run();
  await Promise.all([STEPS.research[1](env), STEPS.research[1](env)]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM quotes WHERE lead_id='lead-idempotent'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM quotes WHERE agent_dedupe_key='research:lead-idempotent'").first()).n, 1);
});

test('concurrent project builds are fenced to one lease owner', async () => {
  const env = envWithDb();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-build-lock','Test automation','automation','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES ('project-build-lock','lead-build-lock','automation','Test automation',datetime('now'),datetime('now'))"),
  ]);
  const results = await Promise.allSettled([
    buildProject(env, 'project-build-lock'),
    buildProject(env, 'project-build-lock'),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.status === 409).length, 1);
  const project = await env.DB.prepare("SELECT status,build_claim_token FROM projects WHERE id='project-build-lock'").first();
  assert.equal(project.status, 'built');
  assert.equal(project.build_claim_token, null);
  assert.ok((await env.DB.prepare("SELECT COUNT(*) AS n FROM deliverables WHERE project_id='project-build-lock'").first()).n > 0);
});

test('project QA is fenced by the same lease as builds and releases it after success', async () => {
  const env = envWithDb();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-qa-lock','QA lock test','automation','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES ('project-qa-lock','lead-qa-lock','automation','QA lock test',datetime('now'),datetime('now'))"),
  ]);
  await buildProject(env, 'project-qa-lock');
  const report = await qaProject(env, 'project-qa-lock');
  assert.equal(report.passed, true);
  const project = await env.DB.prepare("SELECT status,build_claim_token,build_locked_at,qa_report FROM projects WHERE id='project-qa-lock'").first();
  assert.equal(project.status, 'ready');
  assert.equal(project.build_claim_token, null);
  assert.equal(project.build_locked_at, null);
  assert.ok(project.qa_report);
});

test('QA cannot inspect or approve a project while another operation owns its lease', async () => {
  const env = envWithDb();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-qa-busy','QA busy test','automation','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,status,build_claim_token,build_locked_at,created_at,updated_at) VALUES ('project-qa-busy','lead-qa-busy','automation','QA busy test','built','active-operation','2099-01-01T00:00:00.000Z',datetime('now'),datetime('now'))"),
  ]);
  await assert.rejects(() => qaProject(env, 'project-qa-busy'), (error) => error.status === 409);
  const project = await env.DB.prepare("SELECT status,qa_report,build_claim_token FROM projects WHERE id='project-qa-busy'").first();
  assert.equal(project.status, 'built');
  assert.equal(project.qa_report, null);
  assert.equal(project.build_claim_token, 'active-operation');
});

test('a completed project build cannot be overwritten without explicit confirmation', async () => {
  const env = envWithDb();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-build-confirm','Build confirmation','automation','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES ('project-build-confirm','lead-build-confirm','automation','Build confirmation',datetime('now'),datetime('now'))"),
  ]);
  await buildProject(env, 'project-build-confirm');
  const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM deliverables WHERE project_id='project-build-confirm'").first();
  await assert.rejects(() => buildProject(env, 'project-build-confirm'), /Confirm overwrite explicitly/);
  const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM deliverables WHERE project_id='project-build-confirm'").first();
  assert.equal(after.n, before.n);
  assert.equal((await env.DB.prepare("SELECT build_claim_token FROM projects WHERE id='project-build-confirm'").first()).build_claim_token, null);
});

test('support reply and marketing draft side effects are idempotent under concurrent retries', async () => {
  const env = envWithDb();
  await env.DB.prepare(`INSERT INTO leads (id,business_name,contact_name,service_type,intake,created_at,updated_at)
    VALUES ('lead-support-idempotent','Test support business','Sam','website','{}',datetime('now'),datetime('now'))`).run();
  await env.DB.prepare("INSERT INTO conversations (id,lead_id,subject,created_at) VALUES ('conversation-idempotent','lead-support-idempotent','Test support',datetime('now'))").run();
  await Promise.all([STEPS.support[1](env), STEPS.support[1](env)]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE agent_dedupe_key='support-reply:conversation-idempotent'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='external_message' AND ref_id='agent-support-conversation-idempotent'").first()).n, 1);

  await Promise.all([STEPS.marketing[1](env, 'cron:test:marketing'), STEPS.marketing[1](env, 'cron:test:marketing')]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM marketing_content WHERE agent_dedupe_key='content:post:cron:test:marketing'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM marketing_assets WHERE content_id=(SELECT id FROM marketing_content WHERE agent_dedupe_key='content:post:cron:test:marketing')").first()).n, 1);
});

test('draft invoice and owner approval commit atomically and recover an older missing approval', async () => {
  const env = envWithDb();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-invoice-once','Test invoice','website','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at) VALUES ('quote-invoice-once','lead-invoice-once','[]',10000,5000,'accepted',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES ('project-invoice-once','lead-invoice-once','website','Test invoice',datetime('now'),datetime('now'))"),
  ]);
  const [first, concurrent] = await Promise.all([
    draftInvoice(env, 'project-invoice-once', 'deposit'),
    draftInvoice(env, 'project-invoice-once', 'deposit'),
  ]);
  assert.equal([first, concurrent].filter(Boolean).length, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM invoices WHERE project_id='project-invoice-once' AND kind='deposit'").first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='issue_invoice'").first()).n, 1);
  await env.DB.prepare("DELETE FROM approvals WHERE type='issue_invoice'").run();
  assert.equal(await draftInvoice(env, 'project-invoice-once', 'deposit'), null);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='issue_invoice'").first()).n, 1);
});

test('invoice numbers remain unique when project IDs share an eight-character prefix', async () => {
  const env = envWithDb();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-prefix-a','Prefix A','website','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at) VALUES ('lead-prefix-b','Prefix B','website','{}',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at) VALUES ('quote-prefix-a','lead-prefix-a','[]',10000,5000,'accepted',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at) VALUES ('quote-prefix-b','lead-prefix-b','[]',10000,5000,'accepted',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES ('12345678-project-a','lead-prefix-a','website','Prefix A',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES ('12345678-project-b','lead-prefix-b','website','Prefix B',datetime('now'),datetime('now'))"),
  ]);
  const first = await draftInvoice(env, '12345678-project-a', 'deposit');
  const second = await draftInvoice(env, '12345678-project-b', 'deposit');
  assert.ok(first);
  assert.ok(second);
  const rows = await env.DB.prepare("SELECT number FROM invoices WHERE project_id IN ('12345678-project-a','12345678-project-b') ORDER BY project_id").all();
  assert.equal(rows.results.length, 2);
  assert.notEqual(rows.results[0].number, rows.results[1].number);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE type='issue_invoice'").first()).n, 2);
});

test('quote revisions remain supported for the same lead', async () => {
  const env = envWithDb();
  await env.DB.prepare(`INSERT INTO leads (id,business_name,service_type,intake,created_at,updated_at)
    VALUES ('lead-quote-revisions','Quote revisions','website','{}',datetime('now'),datetime('now'))`).run();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at) VALUES ('quote-revision-a','lead-quote-revisions','[]',10000,5000,'draft',datetime('now'),datetime('now'))"),
    env.DB.prepare("INSERT INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at) VALUES ('quote-revision-b','lead-quote-revisions','[]',12000,6000,'draft',datetime('now'),datetime('now'))"),
  ]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM quotes WHERE lead_id='lead-quote-revisions' AND status='draft'").first()).n, 2);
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

test('pipeline steps are deduplicated by input validation and ordered by dependency', async () => {
  const env = envWithDb();
  await assert.rejects(() => enqueueAgentSteps(env, ['research', 'research'], '2026-12-11T00:00:00.000Z'), /Duplicate specialist step/);
  await assert.rejects(() => enqueueAgentSteps(env, ['unknown'], '2026-12-11T00:00:00.000Z'), /Unknown step/);
  await enqueueAgentSteps(env, ['build', 'research'], '2026-12-11T00:00:01.000Z');
  const rows = await env.DB.prepare('SELECT step_name,depends_on_id,id FROM agent_work_queue ORDER BY created_at').all();
  assert.deepEqual(rows.results.map(({ step_name }) => step_name), ['research', 'build']);
  assert.equal(rows.results[1].depends_on_id, rows.results[0].id);
});
