// Rule-based "departments". Every step is bounded so one invocation stays within the
// Workers Free limit of 50 D1 queries. Agents only draft; approvals gate anything external or financial.
import { service, gbp, depositFor } from '../../../packages/shared/pricing.js';
import { q, all, one, run, uid, now, addDays, auditStmt, approvalStmt, getSettings, isStopped, fail } from './lib.js';
import { build, qaCheck, projectType, websiteSections } from './builders.js';
import { projectFiles, snapshotStmts } from './versions.js';
import { websiteCopy, personalNote, adWording } from './ai.js';
import { buildPromoSvg } from './marketing.js';
import { recordOperationalAlert } from './ops-alerts.js';

export const parseLead = (r) => r && { ...r, intake: JSON.parse(r.intake || '{}') };

const BANDS = { 'under-100': 5, '100-200': 15, '200-350': 22, '350-plus': 25, unsure: 8 };
export function scoreLead(lead) {
  const i = lead.intake || {};
  let score = 0;
  if (lead.email) score += 20;
  if (lead.contact_name) score += 5;
  if (projectType(lead.service_type)) score += 15;
  score += BANDS[i.budget] || 0;
  score += Math.min(15, Math.floor((i.goals || '').length / 10));
  if (i.timeline && i.timeline !== 'flexible') score += 10;
  if (lead.source === 'intake') score += 10; // they asked us
  return Math.min(100, score);
}

// Chooses the package, then a price inside its published range from the job's size.
export function autoQuote(lead) {
  const i = lead.intake || {};
  const pages = String(i.pages || '').split(/[,\n;]+/).filter((s) => s.trim()).length;
  const t = lead.service_type;
  let code = null;
  if (t === 'landing') code = 'landing';
  else if (t === 'website') code = /refresh|redesign|existing site/i.test(i.goals || '') ? 'refresh' : pages > 4 || i.budget === '350-plus' ? 'business_site' : 'starter_site';
  else if (t === 'discord') code = /workflow|ticket|onboard|bot|automat/i.test(`${i.discordNeeds} ${i.goals}`) ? 'discord_flows' : 'discord';
  else if (t === 'automation') code = 'automation';
  else if (t === 'maintenance') code = 'care';
  if (!code) return null; // "other" needs a manual quote
  const s = service(code);
  const size = Math.min(1, Math.max(0, pages - 1) / 8 + Math.min(0.5, (i.goals || '').length / 800));
  const round = (v) => Math.round(v / 1000) * 1000 - 100; // £x9 endings
  const price = (x, f) => Math.min(x.max, Math.max(x.min, round(x.min + (x.max - x.min) * f)));
  const items = [{ code, name: s.name + (s.monthly ? ' (first month)' : ''), amount: price(s, size) }];
  if (i.timeline === 'urgent') items.push({ code: 'rush', name: service('rush').name, amount: service('rush').min });
  const total = items.reduce((a, x) => a + x.amount, 0);
  return { items, total, deposit: depositFor(total) };
}

export function proposalText(lead, quote, intro) {
  const hello = `Hi ${lead.contact_name || 'there'},`;
  if (!quote) return `${hello}\n\nThanks for your enquiry about ${lead.business_name}. Could you tell me a little more about what you need, so I can price it properly?\n\nFox Digital`;
  const lines = quote.items.map((x) => `- ${x.name}: ${gbp(x.amount)}`).join('\n');
  const pay = quote.deposit ? `A 50% deposit (${gbp(quote.deposit)}) is due to start; the balance is due on delivery.` : 'Payment is due on delivery.';
  return `${hello}\n\nThanks for your enquiry about ${lead.business_name}. ${intro ? `${intro}\n\n` : ''}Based on what you sent, here is my quote:\n\n${lines}\nTotal: ${gbp(quote.total)}\n\n${pay}\nScope is what is described in your enquiry; anything extra is quoted first. Reply to accept or to ask questions.\n\nFox Digital`;
}

export const quoteStmt = (env, leadId, quote, id = uid()) =>
  q(env, 'INSERT INTO quotes (id, lead_id, items, total, deposit, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, leadId, JSON.stringify(quote.items), quote.total, quote.deposit, now(), now());

async function research(env) {
  // "Research" = score real leads and draft proposals. Leads are never invented or scraped.
  const rows = (await all(env, "SELECT l.*, (SELECT id FROM quotes WHERE lead_id = l.id LIMIT 1) AS quote_id FROM leads l WHERE l.score IS NULL OR l.proposal IS NULL ORDER BY l.created_at LIMIT 5")).map(parseLead);
  const stmts = [];
  for (const lead of rows) {
    const quote = autoQuote(lead);
    if (quote && !lead.quote_id) stmts.push(quoteStmt(env, lead.id, quote));
    stmts.push(q(env, "UPDATE leads SET score=?, proposal=?, stage=CASE WHEN stage='new' THEN 'qualified' ELSE stage END, updated_at=? WHERE id=?", scoreLead(lead), proposalText(lead, quote), now(), lead.id));
  }
  if (stmts.length) await env.DB.batch(stmts);
  const polished = await polishProposals(env);
  return `Scored ${rows.length} lead(s); AI personalised ${polished} proposal(s)`;
}

async function polishProposals(env) {
  if (!env.AI) return 0;
  const rows = await all(env, "SELECT l.*, qt.items, qt.total, qt.deposit FROM leads l JOIN quotes qt ON qt.lead_id=l.id AND qt.status='draft' WHERE l.ai_polished=0 AND l.proposal IS NOT NULL ORDER BY l.created_at DESC LIMIT 2");
  let done = 0;
  for (const row of rows) {
    const lead = parseLead(row);
    const intro = await personalNote(env, lead, 'proposal');
    if (!intro) continue; // try again next cycle
    const quote = { items: JSON.parse(row.items), total: row.total, deposit: row.deposit };
    await run(env, 'UPDATE leads SET proposal=?, ai_polished=1, updated_at=? WHERE id=?', proposalText(lead, quote, intro), now(), lead.id);
    done++;
  }
  return done;
}

async function hotLeads(env) {
  const { hot_score } = await getSettings(env);
  const rows = (await all(env, "SELECT l.* FROM leads l LEFT JOIN projects p ON p.lead_id = l.id WHERE p.id IS NULL AND l.stage IN ('qualified','quoted','won') AND l.score >= ? ORDER BY l.score DESC LIMIT 10", Number(hot_score) || 70)).map(parseLead);
  const stmts = rows.filter((l) => projectType(l.service_type)).map((l) => projectStmt(env, l));
  if (stmts.length) await env.DB.batch(stmts);
  return `Created ${stmts.length} draft project(s) from hot leads`;
}
export function projectStmt(env, lead, type = projectType(lead.service_type), id = uid()) {
  return q(env, 'INSERT OR IGNORE INTO projects (id, lead_id, customer_id, type, title, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, lead.id, lead.customer_id || null, type, `${lead.business_name}: ${type}`, now(), now());
}

export async function buildProject(env, projectId, { overwrite = false } = {}) {
  const row = await one(env, 'SELECT p.type, p.status AS project_status, l.* FROM projects p JOIN leads l ON l.id = p.lead_id WHERE p.id = ?', projectId);
  if (!row) fail(404, 'Project not found');
  if (row.project_status === 'delivered') fail(409, 'Delivered projects cannot be rebuilt');
  const existingFiles = await one(env, 'SELECT COUNT(*) AS total FROM deliverables WHERE project_id=?', projectId);
  if ((existingFiles?.total || 0) > 0 && row.project_status !== 'draft' && !overwrite) {
    fail(409, 'This project already has generated or edited files. Confirm overwrite explicitly to replace them.');
  }
  const lead = parseLead(row);
  const copy = row.type === 'website' ? await websiteCopy(env, lead, websiteSections(lead)) : null;
  const files = build(row.type, lead, copy);
  const previous = existingFiles?.total ? await projectFiles(env, projectId) : [];
  await env.DB.batch([
    ...(previous.length ? snapshotStmts(env, projectId, 'Before rebuild', previous) : []),
    // A rebuild replaces the whole set, so pages that no longer exist are removed (they stay in the snapshot).
    ...(previous.length ? [q(env, 'DELETE FROM deliverables WHERE project_id=?', projectId)] : []),
    ...files.map((f) => q(env, 'INSERT INTO deliverables (id, project_id, path, content, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(project_id, path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', uid(), projectId, f.path, f.content, now())),
    q(env, "UPDATE projects SET status='built', qa_report=NULL, updated_at=? WHERE id=?", now(), projectId),
    q(env, "UPDATE approvals SET status='superseded', decided_at=? WHERE type='deploy_handover' AND ref_id=? AND status='pending'", now(), projectId),
  ]);
  return files.length;
}

async function buildStep(env) {
  // Disabling the Website or Discord agent also stops automatic builds of that type.
  const rows = await all(env, "SELECT p.id, p.type FROM projects p WHERE p.status='draft' AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.code=p.type AND a.enabled=0) ORDER BY p.created_at LIMIT 2");
  for (const r of rows) {
    // The scheduler only selects draft projects. Rebuilds snapshot any existing files first.
    await buildProject(env, r.id, { overwrite: true });
    await run(env, 'UPDATE agents SET last_run_at=?, last_result=? WHERE code=?', now(), 'Built a deliverable pack', r.type);
  }
  return `Built deliverables for ${rows.length} project(s)`;
}

export async function qaProject(env, projectId) {
  const p = await one(env, 'SELECT * FROM projects WHERE id=?', projectId);
  if (!p) fail(404, 'Project not found');
  if (!['built', 'qa_failed', 'ready'].includes(p.status)) fail(409, 'Build the project before running QA');
  const report = qaCheck(p.type, await all(env, 'SELECT path, content FROM deliverables WHERE project_id=?', projectId));
  const stmts = [q(env, 'UPDATE projects SET status=?, qa_report=?, updated_at=? WHERE id=?', report.passed ? 'ready' : 'qa_failed', JSON.stringify(report), now(), projectId)];
  // Handover is only requested once the customer has been accepted.
  if (report.passed && p.customer_id) {
    const existingHandover = await one(env, "SELECT id FROM approvals WHERE type='deploy_handover' AND ref_id=? AND status IN ('pending','rejected')", p.id);
    if (!existingHandover) stmts.push(q(env, "INSERT OR IGNORE INTO approvals (id,type,ref_id,title,payload,created_at) VALUES (?,?,?,?,?,?)", uid(), 'deploy_handover', p.id, `Deploy / hand over: ${p.title}`, JSON.stringify({ warnings: report.warnings }), now()));
  }
  await env.DB.batch(stmts);
  return report;
}

async function qaStep(env) {
  const rows = await all(env, "SELECT id FROM projects WHERE status='built' ORDER BY updated_at LIMIT 5");
  for (const r of rows) await qaProject(env, r.id);
  // Accepted projects that passed QA earlier still need their handover request.
  await run(env, "INSERT OR IGNORE INTO approvals (id, type, ref_id, title, payload, created_at) SELECT lower(hex(randomblob(16))), 'deploy_handover', p.id, 'Deploy / hand over: ' || p.title, '{}', ? FROM projects p WHERE p.status='ready' AND p.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.type='deploy_handover' AND a.ref_id=p.id AND a.status IN ('pending','rejected')) LIMIT 5", now());
  return `QA checked ${rows.length} project(s)`;
}

export async function draftInvoice(env, projectId, kind) {
  const row = await one(env, "SELECT p.*, qt.total, qt.deposit, (SELECT COALESCE(SUM(amount),0) FROM invoices WHERE project_id=p.id AND status!='void' AND kind!=?) AS billed FROM projects p JOIN quotes qt ON qt.lead_id=p.lead_id AND qt.status='accepted' WHERE p.id=? ORDER BY qt.updated_at DESC LIMIT 1", kind, projectId);
  if (!row) return null;
  const amount = kind === 'deposit' ? row.deposit : row.total - row.billed;
  if (amount <= 0) return null;
  const id = uid();
  const year = new Date().getUTCFullYear();
  const number = `FD-${year}-${id.slice(0, 8).toUpperCase()}`;
  const res = await run(env, 'INSERT OR IGNORE INTO invoices (id, number, project_id, customer_id, kind, amount, created_at) VALUES (?,?,?,?,?,?,?)', id, number, projectId, row.customer_id, kind, amount, now());
  if (!res.meta.changes) return null;
  await approvalStmt(env, 'issue_invoice', id, `Issue ${kind} invoice ${number} for ${gbp(amount)}`).run();
  return id;
}

async function invoiceStep(env) {
  const rows = await all(env, "SELECT p.id FROM projects p WHERE p.status='delivered' AND EXISTS (SELECT 1 FROM quotes qt WHERE qt.lead_id=p.lead_id AND qt.status='accepted') AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.project_id=p.id AND i.kind='final') LIMIT 6");
  let made = 0;
  for (const r of rows) if (await draftInvoice(env, r.id, 'final')) made++;
  return `Drafted ${made} invoice(s)`;
}

/**
 * Invoice issuance is deliberately owner-approved. This scheduled specialist
 * remains as a visible no-op for compatibility with older queue entries;
 * only the issue_invoice approval effect may issue an invoice.
 */
async function issueReadyInvoices() {
  return 'Invoice issuance requires explicit owner approval; drafts are unchanged';
}

export const CHANNELS = {
  own_site: 'Own website', x: 'X (organic post)', linkedin: 'LinkedIn (organic post)', facebook: 'Facebook page / allowed groups',
  reddit: 'Reddit (only where self-promotion is allowed)', classifieds: 'Free classifieds',
};
const ANGLES = [
  ['landing', 'Need one clear page that explains what you do?'],
  ['starter_site', 'New business without a website yet?'],
  ['automation', 'Still copying the same details between apps by hand?'],
  ['care', 'Who is looking after your website each month?'],
  ['refresh', 'Does your website still match your business?'],
];
export function adCopy(channel, n, siteUrl) {
  const [code, hook] = ANGLES[n % ANGLES.length];
  const s = service(code);
  const price = `${s.name} from ${gbp(s.min)}${s.monthly ? '/month' : ''}`;
  const link = siteUrl ? `\n${siteUrl}` : '';
  const body = {
    x: `${hook} ${price}. UK-based, quote first, no surprises.${link}`,
    linkedin: `${hook}\n\n${s.blurb}\n${price}. You get a written quote before any work starts.${link}`,
    facebook: `${hook}\n${s.blurb} ${price}.\nSend a message or use the enquiry form for a quote.${link}`,
    reddit: `[Offer] ${s.name} for small UK businesses\n\nI run a small digital service. ${s.blurb} ${price}. Happy to answer questions here. Check the community rules before posting.${link}`,
    classifieds: `${s.name.toUpperCase()}: UK small businesses\n${s.blurb}\n${price}. Written quote first.${link}`,
    own_site: `${hook}\n\n${s.blurb} ${price}. Tell us what you need and receive a written quote.`,
  }[channel];
  return { title: `${s.name}: ${CHANNELS[channel]}`, body };
}

async function contentStep(env, agent, channels, kind, executionKey) {
  const { site_url } = await getSettings(env);
  const stats = await one(env, "SELECT COUNT(*) AS n, COALESCE(SUM(status='draft'),0) AS drafts FROM marketing_content WHERE kind=?", kind);
  if (stats.drafts >= 10) return `Queue full (${stats.drafts} drafts waiting), nothing added`;
  const channel = channels[stats.n % channels.length];
  const ad = adCopy(channel, stats.n, site_url);
  // AI writes the wording; the price and link are added by code.
  const [code] = ANGLES[stats.n % ANGLES.length];
  const s = service(code);
  const tail = `\n${s.name} from ${gbp(s.min)}${s.monthly ? '/month' : ''}.${site_url ? `\n${site_url}` : ''}`;
  const wording = await adWording(env, s, CHANNELS[channel], channel === 'x' ? 279 - tail.length : 500);
  if (wording) ad.body = wording + tail;
  // Stable IDs make a retried queue task idempotent, including its asset and approval.
  const id = `agent:${executionKey}:marketing:${kind}`;
  await env.DB.batch([
    q(env, 'INSERT OR IGNORE INTO marketing_content (id, channel, kind, title, body, created_at) VALUES (?,?,?,?,?,?)', id, channel, kind, ad.title, ad.body, now()),
    q(env, 'INSERT OR IGNORE INTO marketing_assets (id,content_id,media_type,svg_content,created_at) VALUES (?,?,?, ?,?)', `agent:${executionKey}:asset:${kind}`, id, 'image/svg+xml', buildPromoSvg(ad.title, ad.body), now()),
    approvalStmt(env, 'publish_content', id, `Publish ${kind}: ${ad.title}`),
  ]);
  return `Drafted 1 ${kind} for ${CHANNELS[channel]}`;
}

async function support(env, executionKey) {
  const rows = await all(env, "SELECT c.id, l.business_name, l.contact_name, l.service_type, l.intake FROM conversations c JOIN leads l ON l.id=c.lead_id WHERE c.status='open' AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.direction='out') LIMIT 2");
  const stmts = [];
  for (const r of rows) {
    const id = `agent:${executionKey}:support:${r.id}`;
    const note = (await personalNote(env, parseLead(r), 'reply')) || 'I have your details and will follow up with your quote.';
    stmts.push(q(env, "INSERT OR IGNORE INTO messages (id, conversation_id, direction, body, status, created_at) VALUES (?,?,'out',?,'draft',?)", id, r.id, `Hi ${r.contact_name || 'there'},\n\nThanks for getting in touch about ${r.business_name}. ${note}\n\nFox Digital`, now()),
      approvalStmt(env, 'external_message', id, `Send acknowledgement to ${r.business_name}`));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return `Drafted ${rows.length} reply(ies)`;
}

export async function financeSnapshot(env) {
  return one(env, `SELECT
    (SELECT COALESCE(SUM(amount),0) FROM payments) AS revenue,
    (SELECT COALESCE(SUM(amount),0) FROM payments WHERE substr(created_at,1,7)=substr(?1,1,7)) AS revenue_month,
    (SELECT COALESCE(SUM(i.amount - COALESCE((SELECT SUM(amount) FROM payments p WHERE p.invoice_id=i.id),0)),0) FROM invoices i WHERE i.status='issued') AS outstanding,
    (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE status='approved') AS expenses,
    (SELECT COUNT(*) FROM customers) AS customers, (SELECT COUNT(*) FROM leads) AS leads,
    (SELECT COUNT(*) FROM projects WHERE status!='delivered') AS open_projects,
    (SELECT COUNT(*) FROM invoices WHERE status IN ('draft','issued')) AS open_invoices,
    (SELECT COUNT(*) FROM approvals WHERE status='pending') AS pending_approvals`, now());
}
async function finance(env) {
  const f = await financeSnapshot(env);
  return `Received this month ${gbp(f.revenue_month)}; outstanding ${gbp(f.outstanding)}`;
}

export async function createDailyBusinessReport(env, reportDate = now().slice(0, 10)) {
  const parsedDate = Date.parse(`${reportDate}T00:00:00.000Z`);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(reportDate) && Number.isFinite(parsedDate) && new Date(parsedDate).toISOString().slice(0, 10) === reportDate
    ? reportDate : fail(400, 'Report date must be a valid YYYY-MM-DD date');
  const [finance, leads, work, marketing, inbound] = await Promise.all([
    financeSnapshot(env),
    all(env, "SELECT stage,COUNT(*) AS count FROM leads GROUP BY stage ORDER BY stage"),
    one(env, `SELECT SUM(status='queued') AS queued,SUM(status='running') AS running,SUM(status='failed') AS failed,SUM(status='skipped') AS skipped,SUM(status='done') AS done FROM agent_work_queue`),
    one(env, `SELECT COALESCE(SUM(impressions),0) AS impressions,COALESCE(SUM(clicks),0) AS clicks,COALESCE(SUM(leads),0) AS leads,COALESCE(SUM(conversions),0) AS conversions,COALESCE(SUM(spend_pence),0) AS spend_pence FROM marketing_metrics WHERE metric_date=?`, date),
    one(env, `SELECT COUNT(*) AS enquiries FROM leads WHERE substr(created_at,1,10)=?`, date),
  ]);
  const since = `${date}T00:00:00.000Z`;
  const until = new Date(Date.parse(since) + 86400000).toISOString();
  const failures = await one(env, `SELECT
    (SELECT COUNT(*) FROM agent_tasks WHERE status='failed' AND created_at>=? AND created_at<?) AS failed_steps,
    (SELECT COUNT(*) FROM agent_work_queue WHERE status='failed' AND updated_at>=? AND updated_at<?) AS exhausted_queue_tasks`, since, until, since, until);
  const report = { date, finance, leads, inboundEnquiries: Number(inbound?.enquiries || 0), queue: work, failures, marketing: { ...marketing, spend_policy: '£0' } };
  const stored = await run(env, 'INSERT OR IGNORE INTO daily_business_reports(report_date,report_json,created_at) VALUES(?,?,?)', date, JSON.stringify(report), now());
  if (stored.meta.changes) await auditStmt(env, 'cron', 'business.daily_report.created', date).run();
  const saved = await one(env, 'SELECT report_date,report_json,created_at FROM daily_business_reports WHERE report_date=?', date);
  return { ...saved, created: !!stored.meta.changes };
}

export const STEPS = {
  research: ['sales', research],
  hot_leads: ['runner', hotLeads],
  support: ['support', support],
  build: ['builder', buildStep],
  qa: ['qa', qaStep],
  invoices: ['finance', invoiceStep],
  issue_invoices: ['finance', issueReadyInvoices],
  marketing: ['marketing', (env, executionKey) => contentStep(env, 'marketing', ['own_site', 'linkedin', 'x'], 'post', executionKey)],
  ads: ['ads', (env, executionKey) => contentStep(env, 'ads', ['facebook', 'reddit', 'classifieds', 'x', 'linkedin'], 'ad', executionKey)],
  finance: ['finance', finance],
};
// One cron trigger (see wrangler.toml). The minute chooses the group, so each runs in its own invocation.
export const CRON = '0,3,6,9,12,15,18,21,24,27 */6 * * *';
export const SCHEDULED_STEPS = ['research', 'hot_leads', 'build', 'qa', 'invoices', 'support', 'marketing', 'ads', 'finance'];
// Each scheduled invocation runs one specialist step to stay below the D1 query budget.
export const CRON_GROUPS = {
  0: ['research'],
  3: ['hot_leads'],
  6: ['build'],
  9: ['qa'],
  12: ['invoices'],
  15: ['issue_invoices'], // legacy/manual step; excluded from SCHEDULED_STEPS
  18: ['support'],
  21: ['marketing'],
  24: ['ads'],
  27: ['finance'],
};

export async function runStep(env, name, actor = 'cron', executionKey = uid()) {
  const step = STEPS[name];
  if (!step) fail(404, 'Unknown step');
  if (await isStopped(env)) return { step: name, status: 'skipped', summary: 'Emergency stop is on' };
  const [agent, fn] = step;
  const enabled = await one(env, 'SELECT enabled FROM agents WHERE code=?', agent);
  if (!enabled?.enabled) return { step: name, status: 'skipped', summary: 'Agent is disabled' };
  let status = 'done', summary;
  try { summary = await fn(env, executionKey); }
  catch (e) { console.error(name, e); status = 'failed'; summary = 'Step failed. See Worker logs.'; }
  await env.DB.batch([
    q(env, 'INSERT INTO agent_tasks (id, agent_code, summary, status, created_at) VALUES (?,?,?,?,?)', uid(), agent, summary, status, now()),
    q(env, 'UPDATE agents SET last_run_at=?, last_result=? WHERE code=?', now(), summary, agent),
    auditStmt(env, actor, `agent.${name}.${status}`, summary),
  ]);
  if (status === 'failed') await recordOperationalAlert(env, 'queue_failure');
  return { step: name, status, summary };
}

// Real hand-offs: each of these works on what the one before it produced. Every other step is independent.
const PIPELINE = ['research', 'hot_leads', 'build', 'qa', 'invoices'];

/** Add scheduled specialist work once per cron occurrence. The dedupe key makes retries safe. */
export async function enqueueAgentSteps(env, names, scheduledAt) {
  if (!Array.isArray(names) || names.length === 0) fail(400, 'At least one specialist step is required');
  if (new Set(names).size !== names.length) fail(400, 'Duplicate specialist steps are not allowed');
  for (const name of names) if (!STEPS[name]) fail(404, 'Unknown step');

  // Pipeline work must be enqueued in its declared order. Link each included
  // stage to the preceding included stage, even when intermediate stages are
  // intentionally omitted from this invocation.
  const pipelineIndexes = names.filter((name) => PIPELINE.includes(name)).map((name) => PIPELINE.indexOf(name));
  if (pipelineIndexes.some((value, index) => index > 0 && value <= pipelineIndexes[index - 1])) {
    fail(400, 'Pipeline steps must be enqueued in dependency order');
  }

  const at = new Date(scheduledAt).toISOString();
  const queued = {};
  let previousPipelineStep = null;
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    const [agent] = STEPS[name];
    const dedupeKey = `cron:${at}:${name}`;
    const createdAt = new Date(Date.parse(at) + index).toISOString();
    const dependsOn = PIPELINE.includes(name) ? (queued[previousPipelineStep] || null) : null;
    await run(env, `INSERT OR IGNORE INTO agent_work_queue
      (id,dedupe_key,step_name,agent_code,status,attempts,max_attempts,available_at,created_at,updated_at,depends_on_id)
      VALUES (?,?,?,?,'queued',0,3,?,?,?,?)`,
      uid(), dedupeKey, name, agent, at, createdAt, now(), dependsOn);
    queued[name] = (await one(env, 'SELECT id FROM agent_work_queue WHERE dedupe_key=?', dedupeKey))?.id;
    if (PIPELINE.includes(name)) previousPipelineStep = name;
  }
  return names.length;
}

/** Process one item per invocation; leases recover work after an interrupted Worker execution. */
async function processOneAgentTask(env, actor = 'cron') {
  if (await isStopped(env)) return { status: 'paused', summary: 'Emergency stop is on' };
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recovered = await env.DB.batch([
    q(env, `UPDATE agent_work_queue SET status='queued',locked_at=NULL,claim_token=NULL,available_at=?,updated_at=?
      WHERE status='running' AND locked_at < ? AND attempts < max_attempts`, now(), now(), staleBefore),
    q(env, `UPDATE agent_work_queue SET status='failed',locked_at=NULL,claim_token=NULL,last_error='Worker lease expired after final attempt',updated_at=?
      WHERE status='running' AND locked_at < ? AND attempts >= max_attempts`, now(), staleBefore),
    q(env, `UPDATE agent_work_queue SET status='skipped',last_error='A prerequisite specialist task did not complete',result_summary='Skipped because a prerequisite task failed or was skipped',updated_at=?
      WHERE status='queued' AND depends_on_id IN (SELECT id FROM agent_work_queue WHERE status='failed' OR (status='skipped' AND last_error IS NOT NULL))`, now()),
  ]);
  if ((Number(recovered?.[0]?.meta?.changes || 0) + Number(recovered?.[1]?.meta?.changes || 0)) > 0) {
    console.error('Stuck agent work was recovered after its lease expired');
    await recordOperationalAlert(env, 'queue_failure');
  }
  const candidate = await one(env, `SELECT task.id,task.step_name,task.attempts,task.max_attempts FROM agent_work_queue task
    WHERE task.status='queued' AND task.available_at <= ?
      AND (task.depends_on_id IS NULL OR EXISTS (SELECT 1 FROM agent_work_queue prerequisite WHERE prerequisite.id=task.depends_on_id
        AND (prerequisite.status='done' OR (prerequisite.status='skipped' AND prerequisite.last_error IS NULL))))
    ORDER BY task.created_at LIMIT 1`, now());
  if (!candidate) return { status: 'idle', summary: 'No queued work is ready' };
  const claimedAt = now();
  const claimToken = uid(); // Fences queue-state completion to this exact lease.
  const claim = await run(env, `UPDATE agent_work_queue SET status='running',attempts=attempts+1,locked_at=?,claim_token=?,updated_at=?
    WHERE id=? AND status='queued' AND available_at <= ?`, claimedAt, claimToken, claimedAt, candidate.id, claimedAt);
  if (!claim.meta.changes) return { status: 'busy', summary: 'Another invocation claimed the next task' };
  let result;
  try {
    result = await runStep(env, candidate.step_name, actor, `queue:${candidate.id}`);
  } catch (error) {
    console.error('agent queue', candidate.step_name, error);
    result = { step: candidate.step_name, status: 'failed', summary: 'Step failed unexpectedly' };
  }
  const finishedAt = now();
  if (result.status === 'done') {
    const completion = await run(env, `UPDATE agent_work_queue SET status='done',locked_at=NULL,claim_token=NULL,result_summary=?,last_error=NULL,updated_at=? WHERE id=? AND status='running' AND claim_token=?`, result.summary, finishedAt, candidate.id, claimToken);
    if (completion.meta.changes !== 1) return { status: 'lease_lost', summary: 'Task finished after its lease was reclaimed; stale completion ignored', queueId: candidate.id };
  } else if (result.status === 'skipped') {
    const completion = await run(env, `UPDATE agent_work_queue SET status='skipped',locked_at=NULL,claim_token=NULL,result_summary=?,last_error=NULL,updated_at=? WHERE id=? AND status='running' AND claim_token=?`, result.summary, finishedAt, candidate.id, claimToken);
    if (completion.meta.changes !== 1) return { status: 'lease_lost', summary: 'Task finished after its lease was reclaimed; stale completion ignored', queueId: candidate.id };
  } else {
    const attempts = Number(candidate.attempts) + 1;
    const exhausted = attempts >= Number(candidate.max_attempts);
    const delaySeconds = Math.min(3600, 60 * (2 ** Math.max(0, attempts - 1)));
    const retryAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
    const completion = await run(env, `UPDATE agent_work_queue SET status=?,locked_at=NULL,claim_token=NULL,available_at=?,last_error=?,result_summary=?,updated_at=? WHERE id=? AND status='running' AND claim_token=?`,
      exhausted ? 'failed' : 'queued', retryAt, result.summary, result.summary, finishedAt, candidate.id, claimToken);
    if (completion.meta.changes !== 1) return { status: 'lease_lost', summary: 'Task lost its lease; stale retry ignored', queueId: candidate.id };
    console.error(exhausted ? 'Agent queue task exhausted its retries' : 'Agent queue task failed and will retry');
    await recordOperationalAlert(env, 'queue_failure');
  }
  return { ...result, queueId: candidate.id, attempt: Number(candidate.attempts) + 1 };
}

export async function processAgentQueue(env, actor = 'cron', maxTasks = 1) {
  const limit = Math.max(1, Math.min(3, Number(maxTasks) || 1));
  const results = [];
  for (let i = 0; i < limit; i++) {
    const result = await processOneAgentTask(env, actor);
    results.push(result);
    if (['paused', 'idle', 'busy'].includes(result.status)) break;
  }
  if (limit === 1) return results[0];
  return {
    status: 'processed',
    processed: results.filter((result) => result.queueId).length,
    results,
    summary: results.map((result) => result.summary).filter(Boolean).join('; ') || 'No queued work was ready',
  };
}

export async function agentQueueSnapshot(env) {
  return {
    counts: await one(env, `SELECT
      SUM(CASE WHEN status='queued' THEN 1 ELSE 0 END) AS queued,
      SUM(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running,
      SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN status='skipped' THEN 1 ELSE 0 END) AS skipped
      FROM agent_work_queue`),
    recent: await all(env, `SELECT id,step_name,agent_code,status,attempts,max_attempts,available_at,last_error,result_summary,created_at,updated_at
      FROM agent_work_queue ORDER BY created_at DESC LIMIT 30`),
  };
}
