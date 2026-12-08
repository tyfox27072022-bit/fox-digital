// CEO / Orchestrator: turns a business objective into a bounded queue of existing,
// approval-safe business workflow steps. It never calls external services or spends money.
import { q, all, one, uid, now, isStopped, fail, text } from './lib.js';
import { STEPS, runStep } from './agents.js';
import { ask, safeText } from './ai.js';

const PLAN = [
  ['sales', 'research', 'Research and qualify existing enquiries'],
  ['runner', 'hot_leads', 'Identify priority opportunities and prepare project drafts'],
  ['support', 'support', 'Prepare customer enquiry replies for review'],
  ['builder', 'build', 'Build internal project deliverable drafts'],
  ['qa', 'qa', 'Check project deliverables'],
  ['finance', 'finance', 'Review business financial position'],
  ['marketing', 'marketing', 'Prepare organic marketing content for approval'],
  ['ads', 'ads', 'Prepare promotional drafts for approval'],
  ['finance', 'invoices', 'Prepare invoice drafts where workflow rules allow'],
];

async function businessContext(env) {
  const rows = await all(env, 'SELECT memory_key,memory_value FROM agent_memory WHERE scope IN (?,?) ORDER BY updated_at DESC LIMIT 8', 'business', 'ceo');
  return rows.map((r) => ({ key: String(r.memory_key).slice(0, 80), value: String(r.memory_value).slice(0, 400) }));
}

async function agentContext(env, task) {
  const [memory, previous, handoffs] = await Promise.all([
    businessContext(env),
    all(env, "SELECT agent_code,title,result FROM orchestration_tasks WHERE goal_id=? AND status='done' AND id!=? ORDER BY completed_at DESC LIMIT 5", task.goal_id, task.id),
    all(env, "SELECT id,from_agent,subject,body FROM agent_messages WHERE to_agent=? AND goal_id=? AND status='unread' ORDER BY created_at LIMIT 5", task.agent_code, task.goal_id),
  ]);
  return {
    memory,
    previous: previous.map((r) => ({ agent: r.agent_code, task: String(r.title).slice(0, 100), result: String(r.result || '').slice(0, 300) })),
    handoffs: handoffs.map((r) => ({ id: r.id, from: r.from_agent, subject: String(r.subject).slice(0, 100), body: String(r.body).slice(0, 300) })),
  };
}

async function planGoal(env, title, objective) {
  const properties = { tasks: { type: 'array', items: { type: 'object', properties: {
    step: { type: 'string', enum: Object.keys(STEPS) },
    title: { type: 'string' },
  }, required: ['step', 'title'], additionalProperties: false } } };
  const generated = await ask(env,
    'Act as Fox Digital CEO. Break this objective into an ordered plan using ONLY the allowed workflow step codes. Choose only directly useful steps. Titles must be short and internal. Do not propose spending, contacting customers, publishing, deploying, or any external action.',
    { business: 'Fox Digital', goal: title, objective, businessContext: await businessContext(env), allowedSteps: Object.keys(STEPS) }, properties);
  if (!Array.isArray(generated?.tasks) || !generated.tasks.length) return PLAN;
  const safe = [];
  for (const item of generated.tasks.slice(0, 9)) {
    if (!Object.hasOwn(STEPS, item.step)) continue;
    const label = safeText(item.title, { goal: title, objective }, 100);
    if (label) safe.push([STEPS[item.step][0], item.step, label]);
  }
  return safe.length ? safe : PLAN;
}

export async function createGoal(env, title, objective) {
  if (await isStopped(env)) fail(423, 'Emergency stop is on');
  const plan = await planGoal(env, title, objective);
  const id = uid(), stamp = now();
  await env.DB.batch([
    q(env, "INSERT INTO business_goals (id,title,objective,status,created_at,updated_at) VALUES (?,?,?,'active',?,?)", id, title, objective, stamp, stamp),
    ...plan.map(([agent, step, label]) => q(env,
      "INSERT INTO orchestration_tasks (id,goal_id,agent_code,step_code,title,status,created_at) VALUES (?,?,?,?,?,'queued',?)",
      uid(), id, agent, step, label, stamp)),
  ]);
  return { id, tasks: plan.length, planner: plan === PLAN ? 'safe_fallback' : 'ai_planned' };
}

export async function runNext(env, actor = 'orchestrator') {
  if (await isStopped(env)) return { status: 'stopped', summary: 'Emergency stop is on; no task was run.' };
  const task = await one(env, "SELECT t.*, g.status AS goal_status FROM orchestration_tasks t JOIN business_goals g ON g.id=t.goal_id WHERE t.status='queued' AND g.status='active' ORDER BY t.created_at LIMIT 1");
  if (!task) return { status: 'idle', summary: 'No queued business tasks.' };
  if (!Object.hasOwn(STEPS, task.step_code)) {
    await q(env, "UPDATE orchestration_tasks SET status='blocked',result=?,completed_at=? WHERE id=?", 'Unknown workflow step', now(), task.id).run();
    return { status: 'blocked', taskId: task.id, summary: 'Task references an unavailable workflow step.' };
  }
  // Check least-privilege permissions before claiming the task for execution.
  const permissions = await all(env, 'SELECT permission_code,enabled FROM agent_permissions WHERE agent_code=? AND permission_code IN (?,?)', task.agent_code, 'read_business_data', 'write_internal_drafts');
  const allowed = new Set(permissions.filter((p) => p.enabled === 1).map((p) => p.permission_code));
  if (!allowed.has('read_business_data') || !allowed.has('write_internal_drafts')) {
    const summary = 'Blocked: required read_business_data or write_internal_drafts permission is disabled for this specialist.';
    const blocked = await q(env, "UPDATE orchestration_tasks SET status='blocked',result=?,completed_at=? WHERE id=? AND status='queued'", summary, now(), task.id).run();
    if (!blocked.meta.changes) return { status: 'busy', taskId: task.id, summary: 'Another worker already claimed this task.' };
    await q(env, 'INSERT INTO agent_messages (id,goal_id,task_id,from_agent,to_agent,subject,body,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      uid(), task.goal_id, task.id, task.agent_code, 'ceo', `Permission blocked: ${task.title}`, summary, 'unread', now()).run();
    const remaining = await one(env, "SELECT COUNT(*) AS n FROM orchestration_tasks WHERE goal_id=? AND status IN ('queued','running')", task.goal_id);
    if (!remaining.n) await q(env, "UPDATE business_goals SET status='completed_with_issues',updated_at=? WHERE id=?", now(), task.goal_id).run();
    return { status: 'blocked', taskId: task.id, agent: task.agent_code, summary };
  }

  const started = now();
  const claim = await q(env, "UPDATE orchestration_tasks SET status='running',started_at=? WHERE id=? AND status='queued'", started, task.id).run();
  if (!claim.meta.changes) return { status: 'busy', taskId: task.id, summary: 'Another worker already claimed this task.' };

  try {
    const context = await agentContext(env, task);
    const result = await runStep(env, task.step_code, actor, context);
    if (context.handoffs.length) await env.DB.batch(context.handoffs.map((message) => q(env, "UPDATE agent_messages SET status='read',read_at=? WHERE id=? AND status='unread'", now(), message.id)));
    const status = result.status === 'done' ? 'done' : result.status === 'skipped' ? 'blocked' : 'failed';
    const summary = result.summary || 'Workflow completed without a summary';
    await q(env, 'INSERT INTO agent_messages (id,goal_id,task_id,from_agent,to_agent,subject,body,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      uid(), task.goal_id, task.id, task.agent_code, 'ceo', `${status === 'blocked' ? 'Blocked' : status === 'failed' ? 'Failed' : 'Completed'}: ${task.title}`, summary.slice(0, 2000), 'unread', now()).run();
    const next = await one(env, "SELECT agent_code FROM orchestration_tasks WHERE goal_id=? AND status='queued' AND id!=? ORDER BY created_at LIMIT 1", task.goal_id, task.id);
    if (next && next.agent_code !== task.agent_code) {
      await q(env, 'INSERT INTO agent_messages (id,goal_id,task_id,from_agent,to_agent,subject,body,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        uid(), task.goal_id, task.id, task.agent_code, next.agent_code, `Handoff: ${task.title}`, summary.slice(0, 1000), 'unread', now()).run();
    }
    await q(env, 'UPDATE orchestration_tasks SET status=?,result=?,completed_at=? WHERE id=?', status, summary.slice(0, 1000), now(), task.id).run();
    const remaining = await one(env, "SELECT COUNT(*) AS n FROM orchestration_tasks WHERE goal_id=? AND status IN ('queued','running')", task.goal_id);
    if (!remaining.n) {
      const issues = await one(env, "SELECT COUNT(*) AS n FROM orchestration_tasks WHERE goal_id=? AND status IN ('failed','blocked')", task.goal_id);
      await q(env, "UPDATE business_goals SET status=?,updated_at=? WHERE id=?",
        issues.n ? 'completed_with_issues' : 'completed', now(), task.goal_id).run();
    }
    return { status, taskId: task.id, agent: task.agent_code, step: task.step_code, summary };
  } catch (error) {
    const failure = String(error?.message || 'Task failed').slice(0, 1000);
    // A failed specialist must report to the CEO; failures are never silently lost.
    await env.DB.batch([
      q(env, "UPDATE orchestration_tasks SET status='failed',result=?,completed_at=? WHERE id=?", failure, now(), task.id),
      q(env, 'INSERT INTO agent_messages (id,goal_id,task_id,from_agent,to_agent,subject,body,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        uid(), task.goal_id, task.id, task.agent_code, 'ceo', `Failed: ${task.title}`, failure.slice(0, 2000), 'unread', now()),
      q(env, "UPDATE business_goals SET status='failed',updated_at=? WHERE id=?", now(), task.goal_id),
    ]);
    throw error;
  }
}

export async function overview(env) {
  const [goals, tasks, memory] = await Promise.all([
    all(env, 'SELECT * FROM business_goals ORDER BY created_at DESC LIMIT 20'),
    all(env, 'SELECT * FROM orchestration_tasks ORDER BY created_at DESC LIMIT 100'),
    all(env, 'SELECT scope,memory_key,memory_value,updated_at FROM agent_memory ORDER BY updated_at DESC LIMIT 100'),
  ]);
  return { goals, tasks, memory, queued: tasks.filter((t) => t.status === 'queued').length };
}

export async function remember(env, scope, key, value) {
  await q(env, 'INSERT INTO agent_memory (id,scope,memory_key,memory_value,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(scope,memory_key) DO UPDATE SET memory_value=excluded.memory_value,updated_at=excluded.updated_at',
    uid(), scope, key, value, now()).run();
}
