// Rule-based "departments". Every step is bounded so one invocation stays within the
// Workers Free limit of 50 D1 queries. Agents only draft; approvals gate anything external or financial.
import { service, gbp, depositFor } from '../../../packages/shared/pricing.js';
import { q, all, one, run, uid, now, addDays, sha256, auditStmt, approvalStmt, getSettings, isStopped, fail } from './lib.js';
import { build, qaCheck, projectType, websiteSections } from './builders.js';
import { projectFiles, snapshotStmts } from './versions.js';
import { websiteCopy, personalNote, adWording } from './ai.js';
import { buildPromoSvg } from './marketing.js';
import { recordOperationalAlert } from './ops-alerts.js';

export const parseLead = (r) => r && { ...r, intake: JSON.parse(r.intake || '{}') };

// Derive a deterministic RFC 4122-shaped identifier for retry-safe agent artifacts.
async function stableUid(value) {
  // RFC 4122 UUIDv5: SHA-1(namespace UUID || UTF-8 name), with a fixed
  // application namespace so retries produce the same standards-compliant ID.
  const namespace = Uint8Array.from([
    0x6b,0xa7,0xb8,0x10,0x9d,0xad,0x11,0xd1,0x80,0xb4,0x00,0xc0,0x4f,0xd4,0x30,0xc8,
  ]);
  const name = new TextEncoder().encode(String(value));
  const input = new Uint8Array(namespace.length + name.length);
  input.set(namespace);
  input.set(name, namespace.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', input));
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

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

export const quoteStmt = (env, leadId, quote, id = uid(), agentDedupeKey = null) => agentDedupeKey
  ? q(env, 'INSERT OR IGNORE INTO quotes (id, lead_id, items, total, deposit, created_at, updated_at, agent_dedupe_key) VALUES (?,?,?,?,?,?,?,?)', id, leadId, JSON.stringify(quote.items), quote.total, quote.deposit, now(), now(), agentDedupeKey)
  : q(env, 'INSERT INTO quotes (id, lead_id, items, total, deposit, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, leadId, JSON.stringify(quote.items), quote.total, quote.deposit, now(), now());

async function research(env) {
  // "Research" = score real leads and draft proposals. Leads are never invented or scraped.
  const rows = (await all(env, "SELECT l.*, (SELECT id FROM quotes WHERE lead_id = l.id LIMIT 1) AS quote_id FROM leads l WHERE l.score IS NULL OR l.proposal IS NULL ORDER BY l.created_at LIMIT 5")).map(parseLead);
  const stmts = [];
  for (const lead of rows) {
    const quote = autoQuote(lead);
    if (quote && !lead.quote_id) stmts.push(quoteStmt(env, lead.id, quote, `agent-quote-${lead.id}`, `research:${lead.id}`));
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
  const claimToken = uid();
  const claimedAt = now();
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const claim = await run(env, `UPDATE projects SET build_claim_token=?,build_locked_at=?
    WHERE id=? AND status!='delivered' AND (build_claim_token IS NULL OR build_locked_at IS NULL OR build_locked_at < ?)`,
  claimToken, claimedAt, projectId, staleBefore);
  if (!claim.meta.changes) {
    const existing = await one(env, 'SELECT status FROM projects WHERE id=?', projectId);
    if (!existing) fail(404, 'Project not found');
    if (existing.status === 'delivered') fail(409, 'Delivered projects cannot be rebuilt');
    fail(409, 'Another build currently owns this project. Retry after it finishes.');
  }
  try {
    // Read the current project and lead only after the lease is acquired. This
    // avoids both stale-status overwrite races and an extra D1 round trip.
    const row = await one(env, 'SELECT p.type, p.status AS project_status, l.* FROM projects p JOIN leads l ON l.id=p.lead_id WHERE p.id=? AND p.build_claim_token=?', projectId, claimToken);
    if (!row) fail(409, 'Project build lease expired before work began.');
    if (row.project_status === 'delivered') fail(409, 'Delivered projects cannot be rebuilt');
    const previous = await projectFiles(env, projectId);
    if (previous.length && row.project_status !== 'draft' && !overwrite) {
      fail(409, 'This project already has generated or edited files. Confirm overwrite explicitly to replace them.');
    }
    const lead = parseLead(row);
    const copy = row.type === 'website' ? await websiteCopy(env, lead, websiteSections(lead)) : null;
    const files = build(row.type, lead, copy);
    const results = await env.DB.batch([
      ...(previous.length ? snapshotStmts(env, projectId, 'Before rebuild', previous, claimToken) : []),
      // A rebuild replaces the whole set, so pages that no longer exist are removed (they stay in the snapshot).
      ...(previous.length ? [q(env, `DELETE FROM deliverables WHERE project_id=? AND EXISTS
        (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)`, projectId, projectId, claimToken)] : []),
      ...files.map((f) => q(env, `INSERT INTO deliverables (id,project_id,path,content,updated_at)
        SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)
        ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at`, uid(), projectId, f.path, f.content, now(), projectId, claimToken)),
      q(env, `UPDATE approvals SET status='superseded',decided_at=? WHERE type='deploy_handover' AND ref_id=? AND status='pending'
        AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)`, now(), projectId, projectId, claimToken),
      q(env, "UPDATE projects SET status='built',qa_report=NULL,build_claim_token=NULL,build_locked_at=NULL,updated_at=? WHERE id=? AND build_claim_token=?", now(), projectId, claimToken),
    ]);
    if (results.at(-1)?.meta?.changes !== 1) fail(409, 'Project build lease expired; the stale build was discarded.');
    return files.length;
  } catch (error) {
    await run(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', projectId, claimToken).catch(() => {});
    throw error;
  }
}

async function buildStep(env) {
  // Disabling the Website or Discord agent also stops automatic builds of that type.
  const rows = await all(env, "SELECT p.id, p.type FROM projects p WHERE p.status='draft' AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.code=p.type AND a.enabled=0) ORDER BY p.created_at LIMIT 2");
  for (const r of rows) {
    // The scheduler only selects draft projects. Rebuilds snapshot any existing files first.
    await buildProject(env, r.id, { overwrite: true });
  }
  return `Built deliverables for ${rows.length} project(s)`;
}

export async function qaProject(env, projectId) {
  // QA and builds share the same fenced project lease. A QA report is only
  // valid for the exact deliverables read while this token owns the project.
  const claimToken = uid();
  const claimedAt = now();
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const claim = await run(env, `UPDATE projects SET build_claim_token=?,build_locked_at=?
    WHERE id=? AND status!='delivered' AND (build_claim_token IS NULL OR build_locked_at IS NULL OR build_locked_at < ?)`,
  claimToken, claimedAt, projectId, staleBefore);
  if (!claim.meta.changes) {
    const existing = await one(env, 'SELECT id,status FROM projects WHERE id=?', projectId);
    if (!existing) fail(404, 'Project not found');
    fail(409, 'Another project operation currently owns this project. Retry after it finishes.');
  }
  try {
    const p = await one(env, 'SELECT * FROM projects WHERE id=? AND build_claim_token=?', projectId, claimToken);
    if (!p) fail(409, 'Project QA lease expired before work began.');
    if (!['built', 'qa_failed', 'ready'].includes(p.status)) fail(409, 'Build the project before running QA');
    const files = await all(env, 'SELECT path, content FROM deliverables WHERE project_id=?', projectId);
    const report = qaCheck(p.type, files);
    const stmts = [q(env, `UPDATE projects SET status=?,qa_report=?,updated_at=?
      WHERE id=? AND build_claim_token=?`, report.passed ? 'ready' : 'qa_failed', JSON.stringify(report), now(), projectId, claimToken)];
    if (report.passed && p.customer_id) {
      const existingHandover = await one(env, "SELECT id FROM approvals WHERE type='deploy_handover' AND ref_id=? AND status IN ('pending','rejected')", p.id);
      if (!existingHandover) stmts.push(q(env, `INSERT OR IGNORE INTO approvals (id,type,ref_id,title,payload,created_at)
        SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)`,
      uid(), 'deploy_handover', p.id, `Deploy / hand over: ${p.title}`, JSON.stringify({ warnings: report.warnings }), now(), projectId, claimToken));
    }
    stmts.push(q(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', projectId, claimToken));
    const results = await env.DB.batch(stmts);
    if (results[0]?.meta?.changes !== 1 || results.at(-1)?.meta?.changes !== 1) fail(409, 'Project QA lease expired; the stale QA result was discarded.');
    return report;
  } catch (error) {
    await run(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', projectId, claimToken).catch(() => {});
    throw error;
  }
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
  const existing = await one(env, 'SELECT id,status,number FROM invoices WHERE project_id=? AND kind=?', projectId, kind);
  if (existing) {
    if (existing.status === 'draft') {
      // Repair the old partial-write case: invoice and approval are now created
      // in one batch, while an existing declined/approved approval stays final.
      await run(env, `INSERT OR IGNORE INTO approvals (id,type,ref_id,title,payload,created_at)
        SELECT ?, 'issue_invoice', ?, ?, '{}', ?
        WHERE NOT EXISTS (SELECT 1 FROM approvals WHERE type='issue_invoice' AND ref_id=?)`,
      uid(), existing.id, `Issue ${kind} invoice ${existing.number}`, now(), existing.id);
    }
    return null;
  }
  const amount = kind === 'deposit' ? row.deposit : row.total - row.billed;
  if (amount <= 0) return null;
  const year = new Date().getUTCFullYear();
  const id = `i-${projectId}-${kind === 'deposit' ? 'deposit' : 'final'}`;
  const number = `FD-${year}-${projectId.toUpperCase()}-${kind === 'deposit' ? 'D' : 'F'}`;
  const results = await env.DB.batch([
    q(env, 'INSERT OR IGNORE INTO invoices (id, number, project_id, customer_id, kind, amount, created_at) VALUES (?,?,?,?,?,?,?)', id, number, projectId, row.customer_id, kind, amount, now()),
    q(env, `INSERT OR IGNORE INTO approvals (id,type,ref_id,title,payload,created_at)
      SELECT ?, 'issue_invoice', ?, ?, '{}', ?
      WHERE NOT EXISTS (SELECT 1 FROM approvals WHERE type='issue_invoice' AND ref_id=?)`,
    uid(), id, `Issue ${kind} invoice ${number} for ${gbp(amount)}`, now(), id),
  ]);
  return results[0].meta.changes ? id : null;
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

async function contentStep(env, agent, channels, kind, operationKey) {
  operationKey ||= `manual:${uid()}`;
  const agentDedupeKey = `content:${kind}:${operationKey}`;
  const existing = await one(env, 'SELECT id FROM marketing_content WHERE agent_dedupe_key=?', agentDedupeKey);
  if (existing) return `Reused existing ${kind} draft ${existing.id}`;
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
  const id = await stableUid(agentDedupeKey);
  await env.DB.batch([
    q(env, 'INSERT OR IGNORE INTO marketing_content (id, channel, kind, title, body, created_at, agent_dedupe_key) VALUES (?,?,?,?,?,?,?)', id, channel, kind, ad.title, ad.body, now(), agentDedupeKey),
    q(env, 'INSERT OR IGNORE INTO marketing_assets (id,content_id,media_type,svg_content,created_at) VALUES (?,?,?, ?,?)', `${id}-asset`, id, 'image/svg+xml', buildPromoSvg(ad.title, ad.body), now()),
    approvalStmt(env, 'publish_content', id, `Publish ${kind}: ${ad.title}`),
  ]);
  return `Drafted 1 ${kind} for ${CHANNELS[channel]}`;
}

async function support(env) {
  const rows = await all(env, "SELECT c.id, l.business_name, l.contact_name, l.service_type, l.intake FROM conversations c JOIN leads l ON l.id=c.lead_id WHERE c.status='open' AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.direction='out') LIMIT 2");
  const stmts = [];
  for (const r of rows) {
    const id = `agent-support-${r.id}`;
    const note = (await personalNote(env, parseLead(r), 'reply')) || 'I have your details and will follow up with your quote.';
    stmts.push(q(env, "INSERT OR IGNORE INTO messages (id, conversation_id, direction, body, status, created_at, agent_dedupe_key) VALUES (?,?,'out',?,'draft',?,?)", id, r.id, `Hi ${r.contact_name || 'there'},\n\nThanks for getting in touch about ${r.business_name}. ${note}\n\nFox Digital`, now(), `support-reply:${r.id}`),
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
  marketing: ['marketing', (env, operationKey) => contentStep(env, 'marketing', ['own_site', 'linkedin', 'x'], 'post', operationKey)],
  ads: ['ads', (env, operationKey) => contentStep(env, 'ads', ['facebook', 'reddit', 'classifieds', 'x', 'linkedin'], 'ad', operationKey)],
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

export async function runStep(env, name, actor = 'cron', queueDedupeKey = null, stopChecked = false) {
  const step = STEPS[name];
  if (!step) fail(404, 'Unknown step');
  if (!stopChecked && await isStopped(env)) return { step: name, status: 'skipped', summary: 'Emergency stop is on' };
  const [agent, fn] = step;
  const enabled = await one(env, 'SELECT enabled FROM agents WHERE code=?', agent);
  if (!enabled?.enabled) return { step: name, status: 'skipped', summary: 'Agent is disabled' };
  let status = 'done', summary;
  try { summary = await fn(env, queueDedupeKey || `${name}:${uid()}`); }
  catch (e) { console.error(name, e); status = 'failed'; summary = 'Step failed. See Worker logs.'; }
  const completion = queueDedupeKey && status === 'done'
    ? [q(env, 'INSERT OR IGNORE INTO agent_task_completions (dedupe_key,step_name,status,summary,completed_at) VALUES (?,?,?,?,?)', queueDedupeKey, name, status, summary, now())]
    : [];
  await env.DB.batch([
    q(env, 'INSERT INTO agent_tasks (id, agent_code, summary, status, created_at) VALUES (?,?,?,?,?)', uid(), agent, summary, status, now()),
    q(env, 'UPDATE agents SET last_run_at=?, last_result=? WHERE code=?', now(), summary, agent),
    auditStmt(env, actor, `agent.${name}.${status}`, summary),
    ...completion,
  ]);
  if (status === 'failed') await recordOperationalAlert(env, 'queue_failure');
  return { step: name, status, summary };
}

// Real hand-offs: each of these works on what the one before it produced. Every other step is independent.
const PIPELINE = ['research', 'hot_leads', 'build', 'qa', 'invoices'];

/** Add scheduled specialist work once per cron occurrence. The dedupe key makes retries safe. */
export async function enqueueAgentSteps(env, names, scheduledAt) {
  if (!Array.isArray(names) || names.length === 0) fail(400, 'At least one specialist step is required');
  for (const name of names) if (!STEPS[name]) fail(404, 'Unknown step');
  const at = new Date(scheduledAt).toISOString();
  if (new Set(names).size !== names.length) fail(400, 'Duplicate specialist step in one schedule');
  const inputOrder = new Map(names.map((name, index) => [name, index]));
  const orderedNames = [...names].sort((a, b) => {
    const ai = PIPELINE.indexOf(a), bi = PIPELINE.indexOf(b);
    if (ai >= 0 && bi >= 0) return ai - bi;
    if (ai >= 0) return -1;
    if (bi >= 0) return 1;
    return inputOrder.get(a) - inputOrder.get(b);
  });
  const queued = {};
  for (let index = 0; index < orderedNames.length; index++) {
    const name = orderedNames[index];
    const step = STEPS[name];
    if (!step) fail(404, 'Unknown step');
    const [agent] = step;
    const dedupeKey = `cron:${at}:${name}`;
    const createdAt = new Date(Date.parse(at) + index).toISOString();
    const pipelineIndex = PIPELINE.indexOf(name);
    const prerequisite = pipelineIndex > 0 && pipelineIndex < PIPELINE.length
      ? PIPELINE.slice(0, pipelineIndex).reverse().find((candidate) => queued[candidate])
      : null;
    await run(env, `INSERT OR IGNORE INTO agent_work_queue
      (id,dedupe_key,step_name,agent_code,status,attempts,max_attempts,available_at,created_at,updated_at,depends_on_id)
      VALUES (?,?,?,?,'queued',0,3,?,?,?,?)`,
      uid(), dedupeKey, name, agent, at, createdAt, now(), prerequisite ? queued[prerequisite] : null);
    queued[name] = (await one(env, 'SELECT id FROM agent_work_queue WHERE dedupe_key=?', dedupeKey))?.id;
  }
  return orderedNames.length;
}

function dependencyCycles(rows) {
  const dependencies = new Map(rows.map((row) => [row.id, row.depends_on_id]));
  const state = new Map();
  const stack = [];
  const cycles = new Set();
  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    const dependency = dependencies.get(id);
    if (dependency && dependencies.has(dependency)) {
      if (state.get(dependency) === 1) {
        for (let index = stack.lastIndexOf(dependency); index < stack.length; index++) cycles.add(stack[index]);
      } else if (!state.has(dependency)) visit(dependency);
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of dependencies.keys()) if (!state.has(id)) visit(id);
  return [...cycles];
}

/** Process one item per invocation; leases recover work after an interrupted Worker execution. */
async function processOneAgentTask(env, actor = 'cron') {
  if (await isStopped(env)) return { status: 'paused', summary: 'Emergency stop is on' };
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recoveredAt = now();
  const recovered = await env.DB.batch([
    q(env, `UPDATE agent_work_queue SET status='queued',locked_at=NULL,claim_token=NULL,
      available_at=strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || CASE WHEN attempts<=1 THEN 60 WHEN attempts=2 THEN 120 WHEN attempts=3 THEN 240 WHEN attempts=4 THEN 480 WHEN attempts=5 THEN 960 ELSE 3600 END || ' seconds'),updated_at=?
      WHERE status='running' AND (locked_at IS NULL OR locked_at < ?) AND attempts < max_attempts`, recoveredAt, recoveredAt, staleBefore),
    q(env, `UPDATE agent_work_queue SET status='failed',locked_at=NULL,claim_token=NULL,last_error='Worker lease expired after final attempt',updated_at=?
      WHERE status='running' AND (locked_at IS NULL OR locked_at < ?) AND attempts >= max_attempts`, now(), staleBefore),
    q(env, `UPDATE agent_work_queue SET status='skipped',last_error='A prerequisite specialist task did not complete',result_summary='Skipped because a prerequisite task failed or was skipped',updated_at=?
      WHERE status='queued' AND depends_on_id IN (SELECT id FROM agent_work_queue WHERE status='failed' OR (status='skipped' AND last_error IS NOT NULL))`, now()),
  ]);
  if ((Number(recovered?.[0]?.meta?.changes || 0) + Number(recovered?.[1]?.meta?.changes || 0)) > 0) {
    console.error('Stuck agent work was recovered after its lease expired');
    await recordOperationalAlert(env, 'queue_failure');
  }
  const candidate = await one(env, `SELECT task.id,task.dedupe_key,task.step_name,task.attempts,task.max_attempts,
      completion.status AS completed_status,completion.summary AS completed_summary
    FROM agent_work_queue task LEFT JOIN agent_task_completions completion ON completion.dedupe_key=task.dedupe_key
    WHERE task.status='queued' AND task.available_at <= ?
      AND (completion.dedupe_key IS NOT NULL OR task.depends_on_id IS NULL OR EXISTS (SELECT 1 FROM agent_work_queue prerequisite WHERE prerequisite.id=task.depends_on_id
        AND (prerequisite.status='done' OR (prerequisite.status='skipped' AND prerequisite.last_error IS NULL))))
    ORDER BY task.created_at LIMIT 1`, now());
  if (!candidate) {
    const cycles = dependencyCycles(await all(env, "SELECT id,depends_on_id FROM agent_work_queue WHERE status='queued' AND depends_on_id IS NOT NULL"));
    if (cycles.length) {
      await env.DB.batch([
        ...cycles.map((id) => q(env, "UPDATE agent_work_queue SET status='failed',claim_token=NULL,last_error='Dependency cycle detected',result_summary='Dependency cycle detected',updated_at=? WHERE id=? AND status='queued'", now(), id)),
        q(env, `UPDATE agent_work_queue SET status='skipped',last_error='A prerequisite specialist task did not complete',result_summary='Skipped because a prerequisite specialist task failed or was skipped',updated_at=?
          WHERE status='queued' AND depends_on_id IN (SELECT id FROM agent_work_queue WHERE status='failed' OR (status='skipped' AND last_error IS NOT NULL))`, now()),
      ]);
      await recordOperationalAlert(env, 'queue_failure');
      return { status: 'cycle_detected', summary: `Failed ${cycles.length} queued task(s) with dependency cycles` };
    }
    return { status: 'idle', summary: 'No queued work is ready' };
  }
  const claimedAt = now();
  const claimToken = uid(); // Fences queue-state completion to this exact lease.
  const claim = await run(env, `UPDATE agent_work_queue SET status='running',attempts=attempts+1,locked_at=?,claim_token=?,updated_at=?
    WHERE id=? AND status='queued' AND available_at <= ?`, claimedAt, claimToken, claimedAt, candidate.id, claimedAt);
  if (!claim.meta.changes) return { status: 'busy', summary: 'Another invocation claimed the next task' };
  let result;
  if (candidate.completed_status) {
    result = { step: candidate.step_name, status: candidate.completed_status, summary: candidate.completed_summary, replayed: true };
  } else {
    try {
      result = await runStep(env, candidate.step_name, actor, candidate.dedupe_key, true);
    } catch (error) {
      console.error('agent queue', candidate.step_name, error);
      result = { step: candidate.step_name, status: 'failed', summary: 'Step failed unexpectedly' };
    }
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
    if (['paused', 'idle', 'busy', 'cycle_detected'].includes(result.status)) break;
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
