import { SERVICES, HOSTING_PLANS, depositFor, service } from '../../../packages/shared/pricing.js';
import * as L from './lib.js';
import { q, all, one, run, uid, now, addDays, fail, text, email, pence, audit, auditStmt, approvalStmt } from './lib.js';
import { parseLead, autoQuote, proposalText, scoreLead, quoteStmt, projectStmt, draftInvoice, buildProject, qaProject, runStep, financeSnapshot, createDailyBusinessReport, STEPS, CRON_GROUPS, enqueueAgentSteps, processAgentQueue, agentQueueSnapshot, SCHEDULED_STEPS } from './agents.js';
import { decide } from './approvals.js';
import { projectType, discordPlan } from './builders.js';
import { provision } from './discord.js';
import { handleDiscordInteraction } from './discord-interactions.js';
import { invoiceHtml } from './invoice.js';
import { ask, askDetailed, callsToday, dailyLimit, providerStatus } from './ai.js';
import { isPublicSiteFile, projectFiles, filesHash, snapshotStmts } from './versions.js';
import { domainRecord, verifyDomain } from './domains.js';
import { handleStripeWebhook, retryCheckoutFulfilment } from './stripe.js';
import { createEmbeddedCheckout, getCheckoutOrder } from './checkout.js';
import { getPublicHostingSite, createHostingCheckout, createHostingPortal, normalizeCustomDomain, expireHostingGrace } from './hosting.js';
import { marketingOverview, createCampaign, updateCampaignStatus, scheduleContent, markMarketingPosted, recordMarketingMetrics, createWeeklyMarketingReport, processDueMarketing, startGoogleOAuth, completeGoogleOAuth, disconnectGoogle, readGoogleSearchConsole, readGoogleAnalytics } from './marketing.js';
import { recordOperationalAlert, listOperationalAlerts, resolveOperationalAlert } from './ops-alerts.js';

const routes = [];
const route = (method, path, handler, { open = false } = {}) =>
  routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[\\w-]+)') + '$'), handler, open });

const SERVICE_TYPES = ['website', 'landing', 'discord', 'automation', 'maintenance', 'other'];
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

function readLead(body) {
  return {
    business_name: text(body.businessName, 'Business name', { max: 100, required: true }),
    contact_name: text(body.contactName, 'Contact name', { max: 100 }),
    service_type: pick(body.serviceType, SERVICE_TYPES, 'other'),
    intake: {
      goals: text(body.goals, 'Goals', { max: 2000, multiline: true }),
      pages: text(body.pages, 'Pages', { max: 500 }),
      colours: text(body.colours, 'Colours', { max: 200 }),
      references: text(body.references, 'Reference links', { max: 1000, multiline: true }),
      discordNeeds: text(body.discordNeeds, 'Discord needs', { max: 1000, multiline: true }),
      budget: pick(body.budget, ['under-100', '100-200', '200-350', '350-plus', 'unsure'], 'unsure'),
      timeline: pick(body.timeline, ['urgent', '2-4-weeks', 'flexible'], 'flexible'),
    },
  };
}
async function enforcePublicRateLimit(env, request, scope, identity, limit) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const pepper = env.AUTH_PEPPER || 'fox';
  const windowStart = Math.floor(Date.now() / 3_600_000) * 3600;
  const keys = [
    { hash: await L.sha256(`${pepper}:public:${scope}:ip:${ip}`), limit: 30 },
    { hash: await L.sha256(`${pepper}:public:${scope}:identity:${identity}`), limit },
  ];
  await env.DB.batch([
    ...keys.map(({ hash }) => q(env, 'INSERT INTO public_rate_limits (key_hash,window_start,hits) VALUES (?,?,1) ON CONFLICT(key_hash,window_start) DO UPDATE SET hits=hits+1', hash, windowStart)),
    q(env, 'DELETE FROM public_rate_limits WHERE window_start < ?', windowStart - 48 * 3600),
  ]);
  const counts = await Promise.all(keys.map(({ hash }) => one(env, 'SELECT hits FROM public_rate_limits WHERE key_hash=? AND window_start=?', hash, windowStart)));
  if (counts.some((row, index) => Number(row?.hits || 0) > keys[index].limit)) fail(429, 'Too many requests. Please try again later.');
}

const leadStmt = (env, lead) =>
  q(env, 'INSERT INTO leads (id, business_name, contact_name, email, service_type, source, intake, status_token_hash, ip_hash, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    lead.id, lead.business_name, lead.contact_name, lead.email, lead.service_type, lead.source, JSON.stringify(lead.intake), lead.tokenHash || null, lead.ipHash || null, now(), now());

// ---------------- public ----------------
route('POST', '/api/public/checkout/session', async ({ env, body, request }) => createEmbeddedCheckout(env, body, request), { open: true });
route('GET', '/api/public/checkout/order', async ({ env, url }) => getCheckoutOrder(env, url.searchParams.get('session_id')), { open: true });
route('POST', '/api/public/hosting/site', async ({ env, body }) => getPublicHostingSite(env, body.token), { open: true });
route('POST', '/api/public/hosting/checkout', async ({ env, body, request }) => createHostingCheckout(env, body, request), { open: true });
route('POST', '/api/public/hosting/portal', async ({ env, body, request }) => createHostingPortal(env, body, request), { open: true });
route('POST', '/api/public/hosting/domain', async ({ env, body }) => {
  const token = typeof body.token === 'string' ? body.token : '';
  if (!/^[a-f0-9]{48,128}$/i.test(token)) fail(404, 'This private hosting link is invalid');
  const site = await one(env, `SELECT hs.id,hs.plan_code,hs.status,sub.status AS subscription_status,sub.grace_until
    FROM hosted_sites hs LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id
    WHERE hs.manage_token_hash=?`, await L.sha256(token));
  if (!site || site.status !== 'active' || !['business','premium'].includes(site.plan_code)
    || !(['active','trialing'].includes(site.subscription_status)
      || (site.subscription_status === 'past_due' && site.grace_until && site.grace_until > now()))) {
    fail(409, 'Custom domains require an active Business or Premium hosting subscription.');
  }
  const domain = normalizeCustomDomain(body.domain) || fail(400, 'Enter a valid hostname, for example www.example.com');
  const conflict = await one(env, 'SELECT id FROM hosted_sites WHERE custom_domain=? AND id!=?', domain, site.id);
  if (conflict) fail(409, 'That domain is already assigned to another hosted website');
  try {
    const updated = await q(env, `UPDATE hosted_sites SET custom_domain=?,custom_domain_status='pending',updated_at=?
      WHERE id=? AND status='active' AND plan_code IN ('business','premium')`, domain, now(), site.id).run();
    if (!updated.meta.changes) fail(409, 'This hosting plan is no longer eligible for custom domains.');
  } catch (error) {
    if (/UNIQUE constraint failed: hosted_sites.custom_domain/i.test(String(error?.message || error))) {
      fail(409, 'That domain is already assigned to another hosted website');
    }
    throw error;
  }
  await q(env, 'INSERT INTO audit_logs (id,actor,action,detail,created_at) VALUES (?,?,?,?,?)',
    uid(), 'customer', 'website.custom_domain_requested', site.id + ' ' + domain, now()).run();
  return { ok: true, domain, status: 'pending', record: await domainRecord(env, site.id, domain) };
}, { open: true });


route('GET', '/api/health', async ({ env }) => ({ ok: true, mode: env.AI && env.ALLOW_CLOUDFLARE_AI === '1' ? 'cloudflare-ai' : 'templates', paidAi: false }), { open: true });

route('POST', '/api/public/intake', async ({ env, body, request }) => {
  if (body.website_url) return { ok: true }; // honeypot: silently drop bots
  if (body.serviceType === 'discord') fail(400, 'Discord setup is no longer available for new enquiries.');
  if (body.privacyAccepted !== true) fail(400, 'Please confirm you have read the privacy notice');
  const ipHash = await L.sha256(`${env.AUTH_PEPPER || 'fox'}:${request.headers.get('cf-connecting-ip') || 'local'}`);
  const recent = await one(env, 'SELECT SUM(ip_hash=?1) AS mine, COUNT(*) AS total FROM leads WHERE source=\'intake\' AND created_at > ?2', ipHash, addDays(-1 / 24));
  if (recent.mine >= 5 || recent.total >= 30) fail(429, 'Too many enquiries just now. Please try again later.');
  const token = L.randomToken(24);
  const lead = { ...readLead(body), email: email(body.email), id: uid(), source: 'intake', tokenHash: await L.sha256(token), ipHash };
  const stopped = await L.isStopped(env);
  const quote = stopped ? null : autoQuote(lead);
  const convo = uid();
  const stmts = [leadStmt(env, lead),
    q(env, "INSERT INTO lead_interactions (id, lead_id, kind, detail, created_at) VALUES (?,?,'intake','Enquiry submitted through the website',?)", uid(), lead.id, now()),
    q(env, 'INSERT INTO conversations (id, lead_id, subject, created_at) VALUES (?,?,?,?)', convo, lead.id, `Enquiry: ${lead.business_name}`, now()),
    q(env, "INSERT INTO messages (id, conversation_id, direction, body, status, created_at) VALUES (?,?,'in',?,'received',?)", uid(), convo, lead.intake.goals || '(no goals given)', now())];
  if (!stopped) {
    if (quote) stmts.push(quoteStmt(env, lead.id, quote));
    stmts.push(q(env, "UPDATE leads SET score=?, proposal=?, stage='qualified' WHERE id=?", scoreLead(lead), proposalText(lead, quote), lead.id));
  }
  stmts.push(auditStmt(env, 'public', 'intake.received', lead.id));
  await env.DB.batch(stmts);
  // The draft price is NOT shown to the visitor until the owner approves sending it.
  return { ok: true, token };
}, { open: true });

route('POST', '/api/public/status', async ({ env, body }) => {
  const hash = await L.sha256(text(body.token, 'Token', { max: 100, required: true }));
  const lead = await one(env, 'SELECT id, business_name, stage, created_at FROM leads WHERE status_token_hash=?', hash);
  if (!lead) fail(404, 'No enquiry found for that link');
  const quote = await one(env, "SELECT items, total, deposit, status FROM quotes WHERE lead_id=? AND status IN ('sent','accepted') ORDER BY updated_at DESC LIMIT 1", lead.id);
  const project = await one(env, 'SELECT p.id, p.type, p.status, p.customer_id, (SELECT url FROM website_deployments WHERE project_id=p.id ORDER BY created_at DESC LIMIT 1) AS url FROM projects p WHERE lead_id=?', lead.id);
  const invoices = project ? await all(env, "SELECT id, number, amount, status FROM invoices WHERE project_id=? AND status IN ('issued','paid','refunded')", project.id) : [];
  const progress = !project ? null : project.status === 'delivered' ? 'Delivered' : quote?.status === 'accepted' ? 'In progress' : 'Being prepared';
  let preview = null;
  if (project && project.type === 'website' && ['built', 'ready'].includes(project.status)) {
    const files = await projectFiles(env, project.id);
    const index = files.find((f) => f.path === 'index.html');
    if (index) {
      const version = await filesHash(files);
      const approved = await one(env, 'SELECT created_at FROM customer_signoffs WHERE project_id=? AND files_hash=?', project.id, version);
      preview = {
        html: index.content, css: files.find((f) => f.path === 'styles.css')?.content || '',
        pages: files.filter((f) => f.path.endsWith('.html')).map((f) => ({ path: f.path, html: f.content })),
        version, approvedAt: approved?.created_at || null,
        // Only an accepted customer can sign off, and only once the checks have passed.
        canApprove: !approved && !!project.customer_id && project.status === 'ready',
      };
    }
  }
  const revisionRequests = project ? await all(env, "SELECT detail,created_at FROM lead_interactions WHERE lead_id=? AND kind='customer_revision' ORDER BY created_at DESC LIMIT 10", lead.id) : [];
  return {
    business: lead.business_name, received: lead.created_at, stage: lead.stage,
    quote: quote && { ...quote, items: JSON.parse(quote.items) },
    project: project && { type: project.type, progress, url: project.status === 'delivered' ? project.url : null, preview },
    revisionRequests,
    invoices,
  };
}, { open: true });

route('POST', '/api/public/revision-request', async ({ env, body, request }) => {
  const token = text(body.token, 'Token', { max: 100, required: true });
  const hash = await L.sha256(token);
  const lead = await one(env, 'SELECT id FROM leads WHERE status_token_hash=?', hash);
  if (!lead) fail(404, 'This private customer link is invalid');
  const project = await one(env, 'SELECT id,status FROM projects WHERE lead_id=?', lead.id);
  if (!project) fail(409, 'There is no project ready for revision yet');
  if (project.status === 'delivered') fail(409, 'This project has been delivered. Contact support to discuss a change.');
  const count = await one(env, "SELECT COUNT(*) AS total FROM lead_interactions WHERE lead_id=? AND kind='customer_revision' AND created_at>?", lead.id, new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if (Number(count?.total || 0) >= 5) fail(429, 'Too many revision requests. Please try again later.');
  const detail = text(body.request, 'Revision request', { max: 2000, required: true, multiline: true });
  if (detail.trim().length < 20) fail(400, 'Please describe the requested changes in at least 20 characters');
  await enforcePublicRateLimit(env, request, 'revision', lead.id, 5);
  await env.DB.batch([
    q(env, "INSERT INTO lead_interactions (id,lead_id,kind,detail,created_at) VALUES (?,?, 'customer_revision', ?,?)", uid(), lead.id, detail, now()),
    auditStmt(env, 'customer', 'project.revision_requested', project.id),
  ]);
  return { ok: true };
}, { open: true });

route('POST', '/api/public/approve', async ({ env, body, request }) => {
  const hash = await L.sha256(text(body.token, 'Token', { max: 100, required: true }));
  const lead = await one(env, 'SELECT id FROM leads WHERE status_token_hash=?', hash);
  if (!lead) fail(404, 'This private customer link is invalid');
  await enforcePublicRateLimit(env, request, 'approve', lead.id, 10);
  if (body.confirm !== true) fail(400, 'Confirm that you approve this version');
  const project = await one(env, "SELECT id FROM projects WHERE lead_id=? AND type='website' AND status='ready' AND customer_id IS NOT NULL", lead.id);
  if (!project) fail(409, 'There is nothing ready for approval yet');
  const version = await filesHash(await projectFiles(env, project.id));
  if (body.version !== version) fail(409, 'The website has changed since you opened this page. Reload and review it again.');
  await env.DB.batch([
    q(env, 'INSERT OR IGNORE INTO customer_signoffs (id,project_id,files_hash,created_at) VALUES (?,?,?,?)', uid(), project.id, version, now()),
    q(env, "INSERT INTO lead_interactions (id,lead_id,kind,detail,created_at) VALUES (?,?,'customer_approval',?,?)", uid(), lead.id, 'Customer approved website version ' + version.slice(0, 12), now()),
    auditStmt(env, 'customer', 'project.approved', `${project.id} ${version.slice(0, 12)}`),
  ]);
  return { ok: true };
}, { open: true });

route('POST', '/api/public/support', async ({ env, body, request }) => {
  const hash = await L.sha256(text(body.token, 'Token', { max: 100, required: true }));
  const lead = await one(env, 'SELECT id FROM leads WHERE status_token_hash=?', hash);
  if (!lead) fail(404, 'This private customer link is invalid');
  const message = text(body.message, 'Message', { max: 2000, required: true, multiline: true });
  await enforcePublicRateLimit(env, request, 'support', lead.id, 5);
  await env.DB.batch([
    q(env, 'INSERT INTO support_requests (id,lead_id,message,created_at) VALUES (?,?,?,?)', uid(), lead.id, message, now()),
    auditStmt(env, 'customer', 'support.requested', lead.id),
  ]);
  return { ok: true };
}, { open: true });
route('POST', '/api/support/:id/close', async ({ env, params }) => {
  const r = await run(env, "UPDATE support_requests SET status='closed', closed_at=? WHERE id=? AND status='open'", now(), params.id);
  if (!r.meta.changes) fail(409, 'That request is not open');
  await audit(env, 'owner', 'support.closed', params.id);
  return { ok: true };
});
// Everything held about one person, for a data access request.
route('GET', '/api/leads/:id/export', async ({ env, params }) => {
  const { status_token_hash, ip_hash, ...lead } = await getLead(env, params.id);
  const by = (sql) => all(env, sql, lead.id);
  await audit(env, 'owner', 'lead.exported', lead.id);
  return {
    exportedAt: now(), lead,
    quotes: await by('SELECT * FROM quotes WHERE lead_id=?'),
    history: await by('SELECT * FROM lead_interactions WHERE lead_id=?'),
    messages: await by('SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.lead_id=?'),
    support: await by('SELECT * FROM support_requests WHERE lead_id=?'),
    projects: await by('SELECT * FROM projects WHERE lead_id=?'),
    files: await by('SELECT d.path,d.content FROM deliverables d JOIN projects p ON p.id=d.project_id WHERE p.lead_id=?'),
    invoices: await by('SELECT i.* FROM invoices i JOIN projects p ON p.id=i.project_id WHERE p.lead_id=?'),
    payments: await by('SELECT y.* FROM payments y JOIN invoices i ON i.id=y.invoice_id JOIN projects p ON p.id=i.project_id WHERE p.lead_id=?'),
  };
});

route('POST', '/api/public/invoice', async ({ env, body }) => {
  const hash = await L.sha256(text(body.token, 'Token', { max: 100, required: true }));
  const row = await one(env, "SELECT i.id FROM invoices i JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id WHERE l.status_token_hash=? AND i.id=? AND i.status IN ('issued','paid','refunded')", hash, text(body.invoiceId, 'Invoice', { max: 50 }));
  if (!row) fail(404, 'Invoice not found');
  return { html: await invoiceHtml(env, row.id) };
}, { open: true });

// ---------------- auth ----------------
const AUTH_SESSION_COOKIE = "__Host-fox_session";
const AUTH_SESSION_MAX_AGE = 7 * 24 * 60 * 60;

function readAuthCookie(request) {
  const cookieHeader = request.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === AUTH_SESSION_COOKIE) {
      const value = part.slice(separator + 1).trim();
      return /^[a-f0-9]{64}$/i.test(value) ? value : null;
    }
  }
  return null;
}

function authCookieHeader(token) {
  return token
    ? `${AUTH_SESSION_COOKIE}=${token}; Path=/; Max-Age=${AUTH_SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Strict`
    : `${AUTH_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

function authSessionResponse(env, request, token) {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      ...corsHeaders(request, env),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Set-Cookie": authCookieHeader(token),
    },
  });
}

function assertSameOrigin(request) {
  const origin = request.headers.get("origin");
  // Behind the Pages proxy the browser's Origin is the public site, not this Worker's address.
  // publicOrigin() only ever returns that one fixed site or the Worker's own origin.
  if (origin && origin !== new URL(request.url).origin && origin !== L.publicOrigin(request)) fail(403, "Request origin is not allowed");
  if (request.headers.get("sec-fetch-site") === "cross-site") fail(403, "Cross-site requests are not allowed");
}

async function enforceAuthRateLimit(env, request, identity, limit = 10) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const pepper = env.AUTH_PEPPER || "fox";
  const windowStart = Math.floor(Date.now() / 900_000) * 900;
  const keys = [
    await L.sha256(`${pepper}:auth-ip:${ip}`),
    await L.sha256(`${pepper}:auth-identity:${ip}:${identity}`),
  ];
  await env.DB.batch([
    ...keys.map((key) =>
      q(env, "INSERT INTO auth_rate_limits (key_hash, window_start, hits) VALUES (?,?,1) ON CONFLICT(key_hash, window_start) DO UPDATE SET hits=hits+1", key, windowStart)
    ),
    q(env, "DELETE FROM auth_rate_limits WHERE window_start < ?", windowStart - 86_400),
  ]);
  const counts = await Promise.all(
    keys.map((key) => one(env, "SELECT hits FROM auth_rate_limits WHERE key_hash=? AND window_start=?", key, windowStart))
  );
  if (counts.some((row) => Number(row?.hits || 0) > limit)) {
    if (counts.some((row) => Number(row?.hits || 0) === limit + 1)) {
      console.error('Repeated authentication rate limit reached');
      await recordOperationalAlert(env, 'auth_anomaly');
    }
    fail(429, "Too many sign-in attempts. Wait 15 minutes before trying again.");
  }
}

async function newSession(env, userId) {
  const token = L.randomToken();
  await env.DB.batch([
    q(env, 'DELETE FROM sessions WHERE expires_at < ?', now()),
    q(env, 'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)', await L.sha256(token), userId, addDays(7), now()),
  ]);
  return { token };
}
const strongPassword = (p) => { if (typeof p !== 'string' || p.length < 12 || p.length > 200) fail(400, 'Password must be at least 12 characters'); return p; };

route('GET', '/api/auth/state', async ({ env }) => ({ needsSetup: !(await one(env, 'SELECT 1 AS x FROM users LIMIT 1')) }), { open: true });

route('POST', '/api/auth/setup', async ({ env, body, request }) => {
  assertSameOrigin(request);
  await enforceAuthRateLimit(env, request, 'setup', 5);
  if (!env.SETUP_TOKEN || env.SETUP_TOKEN.length < 12) fail(503, 'Set the SETUP_TOKEN secret (12+ characters) first');
  if (!L.safeEqual(await L.sha256(String(body.setupToken || '')), await L.sha256(env.SETUP_TOKEN))) fail(403, 'Setup token is incorrect');
  const addr = email(body.email), password = strongPassword(body.password), id = uid();
  const res = await run(env, 'INSERT INTO users (id, email, password_hash, created_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users)', id, addr, await L.hashPassword(env, password), now());
  if (!res.meta.changes) fail(409, 'An owner account already exists');
  await env.DB.batch([
    ...SERVICES.map((s) => q(env, 'INSERT OR REPLACE INTO services (code, name, min_pence, max_pence, monthly) VALUES (?,?,?,?,?)', s.code, s.name, s.min, s.max, s.monthly ? 1 : 0)),
    auditStmt(env, 'owner', 'auth.setup'),
  ]);
  const session = await newSession(env, id);
  return authSessionResponse(env, request, session.token);
}, { open: true });

route('POST', '/api/auth/login', async ({ env, body, request }) => {
  assertSameOrigin(request);
  const addr = email(body.email);
  await enforceAuthRateLimit(env, request, addr, 10);
  const user = await one(env, 'SELECT * FROM users WHERE email=?', addr);
  const bad = () => fail(401, 'Email or password is incorrect, or the account is briefly locked');
  if (!user || (user.locked_until && user.locked_until > now())) bad();
  if (!(await L.verifyPassword(env, String(body.password || '').slice(0, 200), user.password_hash))) {
    await env.DB.batch([
      q(env, 'UPDATE users SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins >= 4 THEN ? ELSE locked_until END WHERE id=?', addDays(15 / 1440), user.id),
      auditStmt(env, 'public', 'auth.login_failed'),
    ]);
    if (Number(user.failed_logins || 0) === 4) {
      console.error('Repeated owner sign-in failures reached the account lockout threshold');
      await recordOperationalAlert(env, 'auth_anomaly');
    }
    bad();
  }
  await env.DB.batch([q(env, 'UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?', user.id), auditStmt(env, 'owner', 'auth.login')]);
  const session = await newSession(env, user.id);
  return authSessionResponse(env, request, session.token);
}, { open: true });

route('POST', '/api/auth/logout', async ({ env, tokenHash, request }) => {
  await run(env, 'DELETE FROM sessions WHERE token_hash=?', tokenHash);
  return authSessionResponse(env, request, null);
});
route('POST', '/api/auth/password', async ({ env, body, user, request }) => {
  if (!(await L.verifyPassword(env, String(body.current || ''), user.password_hash))) fail(403, 'Current password is incorrect');
  await env.DB.batch([
    q(env, 'UPDATE users SET password_hash=? WHERE id=?', await L.hashPassword(env, strongPassword(body.next)), user.id),
    q(env, 'DELETE FROM sessions WHERE user_id=?', user.id), auditStmt(env, 'owner', 'auth.password_changed'),
  ]);
  return authSessionResponse(env, request, null);
});

// ---------------- dashboard reads ----------------
route('GET', '/api/overview', async ({ env }) => ({
  finance: await financeSnapshot(env),
  agents: await all(env, 'SELECT * FROM agents ORDER BY name'),
  stopped: await L.isStopped(env),
}));
const LISTS = {
  orders: 'SELECT id,email,contact_name,business_name,items,total,contract_total,currency,status,stripe_session_id,created_at,paid_at FROM checkout_orders ORDER BY created_at DESC',
  leads: 'SELECT id, business_name, contact_name, email, service_type, source, score, stage, created_at FROM leads ORDER BY created_at DESC',
  customers: 'SELECT * FROM customers ORDER BY created_at DESC',
  quotes: 'SELECT qt.*, l.business_name FROM quotes qt JOIN leads l ON l.id=qt.lead_id ORDER BY qt.created_at DESC',
  projects: 'SELECT * FROM projects ORDER BY updated_at DESC',
  invoices: 'SELECT i.*, c.business_name, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid FROM invoices i LEFT JOIN customers c ON c.id=i.customer_id ORDER BY i.created_at DESC',
  payments: 'SELECT p.*, i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id ORDER BY p.created_at DESC',
  expenses: 'SELECT * FROM expenses ORDER BY created_at DESC',
  marketing: 'SELECT * FROM marketing_content ORDER BY created_at DESC',
  marketing_campaigns: 'SELECT * FROM marketing_campaigns ORDER BY updated_at DESC',
  marketing_publications: 'SELECT * FROM marketing_publications ORDER BY scheduled_at DESC',
  marketing_metrics: 'SELECT * FROM marketing_metrics ORDER BY metric_date DESC,created_at DESC',
  marketing_reports: 'SELECT * FROM marketing_reports ORDER BY period_end DESC',
  marketing_insights: 'SELECT * FROM marketing_insights ORDER BY created_at DESC',
  approvals: "SELECT * FROM approvals ORDER BY (status='pending') DESC, created_at DESC",
  messages: 'SELECT m.*, l.business_name, l.email FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN leads l ON l.id=c.lead_id ORDER BY m.created_at DESC',
  tasks: 'SELECT * FROM agent_tasks ORDER BY created_at DESC',
  logs: 'SELECT * FROM audit_logs ORDER BY created_at DESC',
  deployments: 'SELECT * FROM website_deployments ORDER BY created_at DESC',
  support: 'SELECT s.*, l.business_name, l.email FROM support_requests s JOIN leads l ON l.id=s.lead_id ORDER BY (s.status=\'open\') DESC, s.created_at DESC',
  hosted_sites: "SELECT hs.id,hs.project_id,hs.slug,hs.status,hs.plan_code,hs.custom_domain,hs.custom_domain_status,hs.created_at,hs.updated_at,p.title,l.business_name,l.email,sub.status AS subscription_status,sub.current_period_end,sub.cancel_at_period_end FROM hosted_sites hs JOIN projects p ON p.id=hs.project_id JOIN leads l ON l.id=p.lead_id LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id ORDER BY hs.created_at DESC",
  hosting_subscriptions: 'SELECT sub.id,sub.hosted_site_id,sub.stripe_subscription_id,sub.plan_code,sub.status,sub.current_period_end,sub.cancel_at_period_end,sub.grace_until,sub.updated_at,sites.slug,l.business_name,l.email FROM hosting_subscriptions sub JOIN hosted_sites sites ON sites.id=sub.hosted_site_id JOIN projects p ON p.id=sites.project_id JOIN leads l ON l.id=p.lead_id ORDER BY sub.updated_at DESC',
  stripe_events: 'SELECT event_id, event_type, object_id, object_type, amount, currency, payment_status, customer_id, customer_email, payment_link_id, metadata, payload_summary, status, received_at, processed_at FROM stripe_webhook_events ORDER BY received_at DESC',
};
route('GET', '/api/list/:name', async ({ env, params, url }) => {
  if (!Object.hasOwn(LISTS, params.name)) fail(404, 'Unknown list');
  const offset = Math.max(0, parseInt(url.searchParams.get('offset')) || 0);
  return { rows: await all(env, `${LISTS[params.name]} LIMIT 100 OFFSET ?`, offset) };
});

// ---------------- leads & sales ----------------
const getLead = async (env, id) => parseLead(await one(env, 'SELECT * FROM leads WHERE id=?', id)) || fail(404, 'Lead not found');
route('GET', '/api/leads/:id', async ({ env, params }) => {
  const { status_token_hash, ip_hash, ...lead } = await getLead(env, params.id);
  return {
    lead,
    quotes: (await all(env, 'SELECT * FROM quotes WHERE lead_id=? ORDER BY created_at DESC', lead.id)).map((x) => ({ ...x, items: JSON.parse(x.items) })),
    interactions: await all(env, 'SELECT * FROM lead_interactions WHERE lead_id=? ORDER BY created_at DESC LIMIT 50', lead.id),
    project: await one(env, 'SELECT * FROM projects WHERE lead_id=?', lead.id),
  };
});
route('POST', '/api/leads', async ({ env, body }) => {
  const lead = { ...readLead(body), email: email(body.email, false), id: uid(), source: 'manual' };
  await env.DB.batch([leadStmt(env, lead), auditStmt(env, 'owner', 'lead.created', lead.id)]);
  return { id: lead.id };
});
route('POST', '/api/leads/:id/note', async ({ env, params, body }) => {
  await getLead(env, params.id);
  await run(env, "INSERT INTO lead_interactions (id, lead_id, kind, detail, created_at) VALUES (?,?,'note',?,?)", uid(), params.id, text(body.note, 'Note', { max: 2000, required: true, multiline: true }), now());
  return { ok: true };
});
route('POST', '/api/leads/:id/stage', async ({ env, params, body }) => {
  const stage = pick(body.stage, ['new', 'qualified', 'quoted', 'lost'], null) || fail(400, 'Invalid stage. "Won" happens by accepting the customer.');
  await env.DB.batch([q(env, "UPDATE leads SET stage=?, updated_at=? WHERE id=? AND stage!='won'", stage, now(), params.id), auditStmt(env, 'owner', 'lead.stage', `${params.id} ${stage}`)]);
  return { ok: true };
});
// UK GDPR erasure. Refused where financial records must be kept.
route('POST', '/api/leads/:id/delete', async ({ env, params }) => {
  const lead = await getLead(env, params.id);
  if (lead.customer_id) fail(409, 'This lead became a customer. Keep financial records; redact other data manually.');
  await env.DB.batch([
    q(env, "DELETE FROM approvals WHERE ref_id IN (SELECT m.id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.lead_id=?1) OR ref_id IN (SELECT id FROM projects WHERE lead_id=?1) OR ref_id IN (SELECT id FROM quotes WHERE lead_id=?1) OR ref_id=?1", lead.id),
    q(env, 'DELETE FROM leads WHERE id=?', lead.id), auditStmt(env, 'owner', 'lead.erased', lead.id),
  ]);
  return { ok: true };
});
route('POST', '/api/leads/:id/quote', async ({ env, params, body }) => {
  const lead = await getLead(env, params.id);
  if (lead.customer_id) fail(409, 'This customer already has an accepted quote');
  let quote;
  if (body.items) {
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 10) fail(400, 'Add 1 to 10 quote items');
    const items = body.items.map((x) => { const s = service(x.code) || fail(400, 'Unknown service'); const amount = pence(x.amount); if (amount < s.min || amount > s.max) fail(400, `${s.name} must be inside its published price range`); return { code: s.code, name: s.name, amount }; });
    const total = items.reduce((a, x) => a + x.amount, 0);
    quote = { items, total, deposit: depositFor(total) };
  } else quote = autoQuote(lead) || fail(400, 'This enquiry needs a manual quote');
  const id = uid();
  await env.DB.batch([
    q(env, "UPDATE quotes SET status='superseded', updated_at=? WHERE lead_id=? AND status IN ('draft','sent')", now(), lead.id),
    quoteStmt(env, lead.id, quote, id),
    q(env, 'UPDATE leads SET proposal=?, ai_polished=0, updated_at=? WHERE id=?', proposalText(lead, quote), now(), lead.id),
    auditStmt(env, 'owner', 'quote.created', id),
  ]);
  return { id };
});
route('POST', '/api/quotes/:id/send', async ({ env, params }) => {
  const quote = await one(env, "SELECT * FROM quotes WHERE id=? AND status IN ('draft','sent')", params.id) || fail(404, 'Open quote not found');
  const lead = await getLead(env, quote.lead_id);
  let convo = await one(env, 'SELECT id FROM conversations WHERE lead_id=? LIMIT 1', lead.id);
  const stmts = [];
  if (!convo) { convo = { id: uid() }; stmts.push(q(env, 'INSERT INTO conversations (id, lead_id, subject, created_at) VALUES (?,?,?,?)', convo.id, lead.id, `Quote: ${lead.business_name}`, now())); }
  const id = uid();
  const body = proposalText(lead, { ...quote, items: JSON.parse(quote.items) });
  stmts.push(q(env, "INSERT INTO messages (id, conversation_id, direction, body, status, created_at) VALUES (?,?,'out',?,'draft',?)", id, convo.id, body, now()),
    approvalStmt(env, 'external_message', id, `Send quote to ${lead.business_name}`, { quoteId: quote.id }));
  await env.DB.batch(stmts);
  return { ok: true };
});
route('POST', '/api/quotes/:id/accept', async ({ env, params, body }) => {
  const quote = await one(env, "SELECT qt.*, l.business_name, l.service_type FROM quotes qt JOIN leads l ON l.id=qt.lead_id WHERE qt.id=? AND qt.status IN ('draft','sent')", params.id) || fail(404, 'Open quote not found');
  const type = projectType(quote.service_type) || pick(body.type, ['website', 'discord', 'automation', 'maintenance'], null) || fail(400, 'Choose a project type');
  await approvalStmt(env, 'accept_customer', quote.id, `Accept customer: ${quote.business_name} (client agreed the quote)`, { type }).run();
  return { ok: true };
});
route('POST', '/api/leads/:id/contract', async ({ env, params, body }) => {
  const lead = await getLead(env, params.id);
  await approvalStmt(env, 'contract', lead.id, `Contract terms: ${lead.business_name}`, { summary: text(body.summary, 'Summary', { max: 1000, required: true }) }).run();
  return { ok: true };
});
// The raw status token is only stored hashed, so a replacement link invalidates the old one.
route('POST', '/api/leads/:id/status-link', async ({ env, params }) => {
  await getLead(env, params.id);
  const token = L.randomToken(24);
  await env.DB.batch([q(env, 'UPDATE leads SET status_token_hash=? WHERE id=?', await L.sha256(token), params.id), auditStmt(env, 'owner', 'lead.status_link', params.id)]);
  return { token };
});
route('POST', '/api/leads/:id/project', async ({ env, params, body }) => {
  const lead = await getLead(env, params.id);
  const type = projectType(lead.service_type) || pick(body.type, ['website', 'discord', 'automation', 'maintenance'], null) || fail(400, 'Choose a project type');
  await env.DB.batch([projectStmt(env, lead, type), auditStmt(env, 'owner', 'project.created', lead.id)]);
  return { ok: true };
});

// ---------------- projects ----------------
const getProject = async (env, id) => (await one(env, 'SELECT * FROM projects WHERE id=?', id)) || fail(404, 'Project not found');

// Issue a one-time Discord activation key only after delivery and full payment.
async function discordKeyHash(secret, value) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
route('POST', '/api/projects/:id/discord-key', async ({ env, params, body }) => {
  await notStopped(env);
  if (body.confirm !== true) fail(400, 'Confirm that the delivered Discord order is fully paid before issuing a key');
  if (!env.AUTH_PEPPER) fail(503, 'AUTH_PEPPER is not configured');
  const p = await getProject(env, params.id);
  if (p.type !== 'discord') fail(400, 'Not a Discord project');
  if (p.status !== 'delivered' || !p.customer_id) fail(409, 'The Discord project must be accepted and marked delivered first');
  const invoices = await one(env, "SELECT COUNT(*) AS total, SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid FROM invoices WHERE project_id=?", p.id);
  if (!invoices?.total || invoices.paid !== invoices.total) fail(409, 'Every project invoice must be paid before issuing a Discord key');
  const existing = await one(env, 'SELECT id FROM discord_order_keys WHERE project_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>? LIMIT 1', p.id, now());
  if (existing) fail(409, 'An active Discord key already exists for this project. Revoke it before issuing another.');
  const value = `FOX-DIGITAL-${L.randomToken(24).toUpperCase()}`;
  const id = uid(), created = now(), expires = addDays(30);
  await env.DB.batch([
    q(env, "INSERT INTO discord_order_keys (id,project_id,key_hash,created_at,expires_at,email_status) VALUES (?,?,?,?,?,'not_configured')", id, p.id, await discordKeyHash(env.AUTH_PEPPER, value), created, expires),
    auditStmt(env, 'owner', 'discord.order_key_issued', p.id),
  ]);
  return { key: value, expiresAt: expires, delivery: 'Show this key to the customer once through a secure channel. It cannot be retrieved again.' };
});
route('GET', '/api/projects/:id', async ({ env, params }) => ({
  project: await getProject(env, params.id),
  files: await all(env, 'SELECT path, content, updated_at FROM deliverables WHERE project_id=? ORDER BY path', params.id),
  hosting: await one(env, 'SELECT id,slug,status,plan_code,created_at,updated_at FROM hosted_sites WHERE project_id=?', params.id),
  versions: await all(env, 'SELECT id,reason,created_at FROM deliverable_versions WHERE project_id=? ORDER BY created_at DESC, rowid DESC', params.id),
  signedOff: !!(await one(env, 'SELECT 1 AS x FROM customer_signoffs WHERE project_id=? AND files_hash=?', params.id, await filesHash(await projectFiles(env, params.id)))),
  discordLive: !!env.DISCORD_BOT_TOKEN,
}));
const notStopped = async (env) => { if (await L.isStopped(env)) fail(423, 'Emergency stop is on'); };
async function claimProjectOperation(env, projectId) {
  const token = uid();
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const result = await run(env, `UPDATE projects SET build_claim_token=?,build_locked_at=?
    WHERE id=? AND status!='delivered'
      AND (build_claim_token IS NULL OR build_locked_at IS NULL OR build_locked_at < ?)`,
  token, now(), projectId, staleBefore);
  if (!result.meta.changes) {
    const project = await one(env, 'SELECT id FROM projects WHERE id=?', projectId);
    if (!project) fail(404, 'Project not found');
    fail(409, 'Another project operation currently owns this project. Retry after it finishes.');
  }
  return token;
}
async function releaseProjectOperation(env, projectId, token) {
  await run(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', projectId, token);
}
route('POST', '/api/projects/:id/build', async ({ env, params, body }) => { await notStopped(env); const overwrite = body?.confirmOverwrite === true; const n = await buildProject(env, params.id, { overwrite }); await audit(env, 'owner', overwrite ? 'project.rebuilt_with_overwrite' : 'project.built', params.id); return { files: n }; });
route('POST', '/api/projects/:id/qa', async ({ env, params }) => { await notStopped(env); const report = await qaProject(env, params.id); await audit(env, 'owner', 'project.qa', `${params.id} passed=${report.passed}`); return report; });
route('POST', '/api/projects/:id/file', async ({ env, params, body }) => {
  await notStopped(env);
  const token = await claimProjectOperation(env, params.id);
  try {
    const p = await one(env, 'SELECT * FROM projects WHERE id=? AND build_claim_token=?', params.id, token);
    if (!p) fail(409, 'Project operation lease expired');
    if (p.status === 'delivered') fail(409, 'Delivered projects are locked');
    if (typeof body.content !== 'string' || body.content.length > 200_000) fail(400, 'File content is missing or too large');
    const path = text(body.path, 'Path', { max: 100 });
    const hosted = await one(env, "SELECT id,plan_code FROM hosted_sites WHERE project_id=? AND status='active'", p.id);
    const plan = HOSTING_PLANS.find((candidate) => candidate.code === hosted?.plan_code);
    if (plan) {
      const usage = await one(env, `SELECT COUNT(*) AS files,
        COALESCE(SUM(length(CAST(content AS BLOB))),0) AS bytes,
        COALESCE(MAX(CASE WHEN path=? THEN length(CAST(content AS BLOB)) END),0) AS old_bytes
        FROM deliverables WHERE project_id=?`, path, p.id);
      if (!usage || usage.files > plan.maxFiles || usage.bytes - usage.old_bytes + new TextEncoder().encode(body.content).length > plan.maxBytes) {
        fail(409, 'This edit would exceed the active hosting plan limits. Upgrade the plan or optimise the website files first.');
      }
    }
    const before = await projectFiles(env, p.id);
    if (!before.some((f) => f.path === path)) fail(404, 'File not found');
    const results = await env.DB.batch([
      ...snapshotStmts(env, p.id, `Before editing ${path}`, before, token),
      q(env, `UPDATE deliverables SET content=?,updated_at=? WHERE project_id=? AND path=?
        AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)`, body.content, now(), p.id, path, p.id, token),
      q(env, "UPDATE projects SET status='built',qa_report=NULL,updated_at=? WHERE id=? AND build_claim_token=?", now(), p.id, token),
      q(env, "UPDATE approvals SET status='superseded',decided_at=? WHERE type='deploy_handover' AND ref_id=? AND status='pending' AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)", now(), p.id, p.id, token),
      q(env, "INSERT INTO audit_logs (id,actor,action,detail,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)", uid(), 'owner', 'project.file_edited', `${p.id} ${path}`, now(), p.id, token),
      q(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', p.id, token),
    ]);
    const editResult = results[snapshotStmts(env, p.id, `Before editing ${path}`, before, token).length];
    if (editResult?.meta?.changes !== 1 || results.at(-1)?.meta?.changes !== 1) fail(409, 'Project operation lease expired; the edit was discarded.');
    return { ok: true };
  } finally { await releaseProjectOperation(env, params.id, token); }
});
route('POST', '/api/projects/:id/restore', async ({ env, params, body }) => {
  await notStopped(env);
  const token = await claimProjectOperation(env, params.id);
  try {
    const p = await one(env, 'SELECT * FROM projects WHERE id=? AND build_claim_token=?', params.id, token);
    if (!p) fail(409, 'Project operation lease expired');
    if (p.status === 'delivered') fail(409, 'Delivered projects are locked');
    if (body.confirm !== true) fail(400, 'Confirm that you want to replace the current files');
    const version = await one(env, 'SELECT files FROM deliverable_versions WHERE id=? AND project_id=?', text(body.versionId, 'Version', { max: 50, required: true }), p.id) || fail(404, 'Version not found');
    const current = await projectFiles(env, p.id);
    const restoredFiles = JSON.parse(version.files);
    const snapshotCount = snapshotStmts(env, p.id, 'Before restore', current, token).length;
    const projectUpdateIndex = snapshotCount + 1 + restoredFiles.length;
    const statements = [
      ...snapshotStmts(env, p.id, 'Before restore', current, token),
      q(env, 'DELETE FROM deliverables WHERE project_id=? AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)', p.id, p.id, token),
      ...restoredFiles.map((file) => q(env, 'INSERT INTO deliverables (id,project_id,path,content,updated_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)', uid(), p.id, file.path, file.content, now(), p.id, token)),
      q(env, "UPDATE projects SET status='built',qa_report=NULL,updated_at=? WHERE id=? AND build_claim_token=?", now(), p.id, token),
      q(env, "UPDATE approvals SET status='superseded',decided_at=? WHERE type='deploy_handover' AND ref_id=? AND status='pending' AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)", now(), p.id, p.id, token),
      q(env, "INSERT INTO audit_logs (id,actor,action,detail,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)", uid(), 'owner', 'project.version_restored', p.id, now(), p.id, token),
      q(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', p.id, token),
    ];
    const results = await env.DB.batch(statements);
    if (results[projectUpdateIndex]?.meta?.changes !== 1 || results.at(-1)?.meta?.changes !== 1) fail(409, 'Project operation lease expired; restore was discarded.');
    return { ok: true };
  } finally { await releaseProjectOperation(env, params.id, token); }
});
// A "Pay now" button sends customers to their own payment account.
const CLIENT_PAY_LINK = /^https:\/\/(buy\.stripe\.com|donate\.stripe\.com|paypal\.me|www\.paypal\.com\/paypalme)\/[A-Za-z0-9_\-/.]{3,120}$/;
const PAY_BLOCK = /<!-- pay:start -->[\s\S]*?<!-- pay:end -->\n?/;
route('POST', '/api/projects/:id/payment-link', async ({ env, params, body }) => {
  await notStopped(env);
  const token = await claimProjectOperation(env, params.id);
  try {
    const p = await one(env, 'SELECT * FROM projects WHERE id=? AND build_claim_token=?', params.id, token);
    if (!p) fail(409, 'Project operation lease expired');
    if (p.type !== 'website' || p.status === 'delivered') fail(409, 'Add the button to a website project before delivery');
    const link = text(body.url, 'Payment link', { max: 200 });
    if (link && !CLIENT_PAY_LINK.test(link)) fail(400, "Use a Stripe Payment Link or PayPal.Me link from the client's own account");
    if (link && body.confirm !== true) fail(400, "Confirm that this link belongs to the client, not to Fox Digital");
    const files = await projectFiles(env, p.id);
    const index = files.find((file) => file.path === 'index.html') || fail(409, 'Build the website first');
    const block = link ? `<!-- pay:start -->\n<section class="contact"><div class="wrap"><p><a class="button" href="${link}" rel="noopener">Pay now</a></p></div></section>\n<!-- pay:end -->\n` : '';
    const html = index.content.replace(PAY_BLOCK, '').replace('</main>', () => `${block}</main>`);
    if (block && !html.includes('<!-- pay:start -->')) fail(409, 'index.html has no </main> tag to place the button before');
    const snapshot = snapshotStmts(env, p.id, 'Before payment button change', files, token);
    const results = await env.DB.batch([
      ...snapshot,
      q(env, `UPDATE deliverables SET content=?,updated_at=? WHERE project_id=? AND path='index.html'
        AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)`, html, now(), p.id, p.id, token),
      q(env, "UPDATE projects SET status='built',qa_report=NULL,updated_at=? WHERE id=? AND build_claim_token=?", now(), p.id, token),
      q(env, "UPDATE approvals SET status='superseded',decided_at=? WHERE type='deploy_handover' AND ref_id=? AND status='pending' AND EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)", now(), p.id, p.id, token),
      q(env, "INSERT INTO audit_logs (id,actor,action,detail,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)", uid(), 'owner', link ? 'project.client_payment_link_added' : 'project.client_payment_link_removed', p.id, now(), p.id, token),
      q(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', p.id, token),
    ]);
    if (results[snapshot.length]?.meta?.changes !== 1 || results.at(-1)?.meta?.changes !== 1) fail(409, 'Project operation lease expired; payment-link change was discarded.');
    return { ok: true };
  } finally { await releaseProjectOperation(env, params.id, token); }
});
route('POST', '/api/projects/:id/plan', async ({ env, params, body }) => {
  await getProject(env, params.id);
  const due = text(body.dueDate, 'Due date', { max: 10 });
  if (due && !(/^\d{4}-\d{2}-\d{2}$/.test(due) && !Number.isNaN(Date.parse(due)))) fail(400, 'Use a date like 2027-01-31');
  await env.DB.batch([
    q(env, 'UPDATE projects SET priority=?, due_date=?, next_action=?, updated_at=? WHERE id=?', pick(body.priority, ['low', 'normal', 'high'], 'normal'), due || null, text(body.nextAction, 'Next action', { max: 200 }) || null, now(), params.id),
    auditStmt(env, 'owner', 'project.planned', params.id),
  ]);
  return { ok: true };
});
// Live Discord changes are an explicit, confirmed owner action for an accepted customer.
route('POST', '/api/projects/:id/provision', async ({ env, params, body }) => {
  await notStopped(env);
  const p = await getProject(env, params.id);
  if (p.type !== 'discord') fail(400, 'Not a Discord project');
  if (!p.customer_id) fail(409, 'Accept the customer first');
  if (body.confirm !== true) fail(400, 'Confirm that the server owner has authorised these changes');
  const file = await one(env, "SELECT content FROM deliverables WHERE project_id=? AND path='discord-plan.json'", p.id);
  let plan;
  try { plan = file ? JSON.parse(file.content) : discordPlan(await getLead(env, p.lead_id)); } catch { fail(400, 'discord-plan.json is not valid JSON'); }
  if (!Array.isArray(plan.roles) || !Array.isArray(plan.categories)) fail(400, 'discord-plan.json needs roles and categories');
  await audit(env, 'owner', 'discord.provision_started', `${p.id} guild ${body.guildId}`);
  const result = await provision(env, body.guildId, plan);
  await env.DB.batch([q(env, 'UPDATE projects SET guild_id=?, updated_at=? WHERE id=?', body.guildId, now(), p.id), auditStmt(env, 'owner', 'discord.provisioned', `created ${result.created.length}, remaining ${result.remaining}`)]);
  return result;
});


// Publish an approved, fully-paid static website using the existing D1 deliverables.
// This deliberately uses no R2 bucket, paid hosting plan, or external deployment service.
route('POST', '/api/projects/:id/host', async ({ env, params, body, request }) => {
  await notStopped(env);
  if (body.confirm !== true) fail(400, 'Confirm that this website is ready to publish');
  const p = await getProject(env, params.id);
  if (p.type !== 'website' || p.status !== 'delivered' || !p.customer_id) fail(409, 'The website must be accepted and delivered before hosting');
  let qa;
  try { qa = JSON.parse(p.qa_report || '{}'); } catch { qa = {}; }
  if (qa.passed !== true) fail(409, 'The website must pass QA before hosting');
  const invoices = await one(env, "SELECT COUNT(*) AS total, SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid FROM invoices WHERE project_id=?", p.id);
  if (!invoices?.total || invoices.paid !== invoices.total) fail(409, 'All project invoices must be paid before publishing');
  const files = await all(env, 'SELECT path,content FROM deliverables WHERE project_id=? ORDER BY path', p.id);
  if (!files.some((f) => f.path === 'index.html')) fail(409, 'The website is missing index.html');
  if (files.length > 40 || files.some((f) => typeof f.content !== 'string' || f.content.length > 200000 || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(f.path) || f.path.split('/').some((s) => s === '.' || s === '..'))) fail(400, 'Website files exceed hosting limits or contain an invalid path');
  const existing = await one(env, 'SELECT id,slug,plan_code FROM hosted_sites WHERE project_id=?', p.id);
  const existingSub = existing ? await one(env, 'SELECT plan_code FROM hosting_subscriptions WHERE hosted_site_id=?', existing.id) : null;
  const base = (p.title || 'website').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'website';
  const slug = existing?.slug || (base + '-' + p.id.replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase());
  const id = existing?.id || uid();
  const timestamp = now();
  const origin = L.publicOrigin(request);
  const url = origin + '/hosted/' + slug + '/';
  const manageToken = L.randomToken(32);
  const manageTokenHash = await L.sha256(manageToken);
  const planCode = existingSub?.plan_code || (existing?.plan_code === 'free' ? 'free' : 'pending');
  await env.DB.batch([
    q(env, "INSERT INTO hosted_sites (id,project_id,slug,status,plan_code,created_at,updated_at,manage_token_hash) VALUES (?,?,?,'active',?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET status='active',plan_code=excluded.plan_code,manage_token_hash=excluded.manage_token_hash,updated_at=excluded.updated_at", id, p.id, slug, planCode, timestamp, timestamp, manageTokenHash),
    auditStmt(env, 'owner', 'website.hosted', p.id + ' ' + slug),
  ]);
  return { ok: true, slug, url, plan: planCode, customerUrl: origin + '/hosting.html#' + manageToken };
});

route('POST', '/api/hosting/:id/access-link', async ({ env, params, request }) => {
  const site = await one(env, 'SELECT id FROM hosted_sites WHERE id=?', params.id) || fail(404, 'Hosted website not found');
  const token = L.randomToken(32);
  await env.DB.batch([
    q(env, 'UPDATE hosted_sites SET manage_token_hash=?,updated_at=? WHERE id=?', await L.sha256(token), now(), site.id),
    auditStmt(env, 'owner', 'website.hosting_access_link_rotated', site.id),
  ]);
  return { url: L.publicOrigin(request) + '/hosting.html#' + token };
});
route('POST', '/api/hosting/:id/domain', async ({ env, params, body }) => {
  const domain = normalizeCustomDomain(body.domain) || fail(400, 'Enter a valid hostname, for example www.example.com');
  const site = await one(env, 'SELECT id,plan_code FROM hosted_sites WHERE id=?', params.id) || fail(404, 'Hosted website not found');
  if (!['business','premium'].includes(site.plan_code)) fail(409, 'Custom domains require Business or Premium hosting');
  const conflict = await one(env, 'SELECT id FROM hosted_sites WHERE custom_domain=? AND id!=?', domain, site.id);
  if (conflict) fail(409, 'That domain is already assigned to another hosted website');
  await env.DB.batch([
    q(env, "UPDATE hosted_sites SET custom_domain=?,custom_domain_status='pending',updated_at=? WHERE id=?", domain, now(), site.id),
    auditStmt(env, 'owner', 'website.custom_domain_requested', site.id + ' ' + domain),
  ]);
  const record = await domainRecord(env, site.id, domain);
  return { ok: true, domain, record, instructions: `First the client adds a TXT record named ${record.name} with the value ${record.value}. Then: ` + 'In Cloudflare, open Workers & Pages > fox-digital > Settings > Domains & Routes > Add Custom Domain. Add this exact hostname to the fox-digital Worker. The domain must be an active zone in this Cloudflare account. After Cloudflare shows it as active, return here and activate the domain mapping.' };
});
route('POST', '/api/hosting/:id/domain/activate', async ({ env, params, body }) => {
  if (body.confirm !== true) fail(400, 'Confirm that Cloudflare has attached this hostname to the fox-digital Worker and its certificate is active');
  const site = await one(env, 'SELECT id,custom_domain,plan_code FROM hosted_sites WHERE id=?', params.id) || fail(404, 'Hosted website not found');
  if (!site.custom_domain) fail(409, 'Add a custom domain first');
  if (!['business','premium'].includes(site.plan_code)) fail(409, 'Custom domains require Business or Premium hosting');
  await verifyDomain(env, site.id, site.custom_domain);
  await env.DB.batch([
    q(env, "UPDATE hosted_sites SET custom_domain_status='active',updated_at=? WHERE id=?", now(), site.id),
    auditStmt(env, 'owner', 'website.custom_domain_activated', site.id + ' ' + site.custom_domain),
  ]);
  return { ok: true, domain: site.custom_domain };
});
route('POST', '/api/hosting/:id/domain/remove', async ({ env, params }) => {
  const site = await one(env, 'SELECT id,custom_domain FROM hosted_sites WHERE id=?', params.id) || fail(404, 'Hosted website not found');
  await env.DB.batch([
    q(env, "UPDATE hosted_sites SET custom_domain=NULL,custom_domain_status='none',updated_at=? WHERE id=?", now(), site.id),
    auditStmt(env, 'owner', 'website.custom_domain_removed', site.id + ' ' + (site.custom_domain || '')),
  ]);
  return { ok: true };
});

route('POST', '/api/hosting/:id/status', async ({ env, params, body }) => {
  const status = body.status;
  if (!['active', 'suspended'].includes(status)) fail(400, 'Status must be active or suspended');
  const row = await one(env, 'SELECT id FROM hosted_sites WHERE id=?', params.id);
  if (!row) fail(404, 'Hosted website not found');
  await env.DB.batch([
    q(env, 'UPDATE hosted_sites SET status=?,updated_at=? WHERE id=?', status, now(), params.id),
    auditStmt(env, 'owner', status === 'active' ? 'website.hosting_restored' : 'website.hosting_suspended', params.id),
  ]);
  return { ok: true, status };
});

// ---------------- money ----------------
// Re-draft an invoice after one was rejected. It still needs approval before it is issued.
route('POST', '/api/projects/:id/invoice', async ({ env, params, body }) => {
  await notStopped(env);
  const p = await getProject(env, params.id);
  const kind = pick(body.kind, ['deposit', 'final'], null) || fail(400, 'Choose deposit or final');
  if (kind === 'final' && p.status !== 'delivered') fail(409, 'Hand over the project before the final invoice');
  await run(env, "DELETE FROM invoices WHERE project_id=? AND kind=? AND status='void'", p.id, kind);
  const id = await draftInvoice(env, p.id, kind) || fail(409, 'Nothing to invoice, or that invoice already exists');
  await audit(env, 'owner', 'invoice.drafted', id);
  return { id };
});
route('GET', '/api/invoices/:id/html', async ({ env, params }) => ({ html: await invoiceHtml(env, params.id) }));
// Owner records money that has really arrived. Nothing here moves money.
route('POST', '/api/invoices/:id/payment', async ({ env, params, body }) => {
  const i = await one(env, "SELECT i.*, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid FROM invoices i WHERE id=?", params.id) || fail(404, 'Invoice not found');
  if (i.status !== 'issued') fail(409, 'Payments can only be recorded on issued invoices');
  const amount = pence(body.amount);
  if (amount > i.amount - i.paid) fail(400, 'Payment is more than the amount due');
  const method = pick(body.method, ['bank', 'stripe', 'paypal'], 'bank');
  const stmts = [q(env, 'INSERT INTO payments (id, invoice_id, amount, method, reference, created_at) VALUES (?,?,?,?,?,?)', uid(), i.id, amount, method, text(body.reference, 'Reference', { max: 100 }), now()),
    auditStmt(env, 'owner', 'payment.recorded', `${i.number} ${amount}`)];
  if (amount === i.amount - i.paid) stmts.push(q(env, "UPDATE invoices SET status='paid' WHERE id=?", i.id));
  await env.DB.batch(stmts);
  return { ok: true };
});
route('POST', '/api/invoices/:id/refund', async () => {
  fail(403, 'Refunds are disabled for Fox Digital. This action is never automated or available through the API.');
});
route('POST', '/api/expenses', async ({ env, body }) => {
  const id = uid(), description = text(body.description, 'Description', { max: 200, required: true }), amount = pence(body.amount);
  await env.DB.batch([q(env, 'INSERT INTO expenses (id, description, amount, created_at) VALUES (?,?,?,?)', id, description, amount, now()),
    approvalStmt(env, 'spend', id, `Review expense £${(amount / 100).toFixed(2)}: ${description}`)]);
  return { id };
});

// ---------------- marketing, approvals, agents, settings ----------------
route('GET', '/api/marketing/overview', async ({ env }) => marketingOverview(env));
route('POST', '/api/marketing/connections/google/start', async ({ env, body, user }) => startGoogleOAuth(env, user, body.purpose));
route('GET', '/api/marketing/connections/google/callback', async ({ env, url }) => completeGoogleOAuth(env, url), { open: true });
route('POST', '/api/marketing/connections/google/disconnect', async ({ env, user }) => disconnectGoogle(env, user.email || 'owner'));
route('POST', '/api/marketing/google/search-console', async ({ env, user }) => readGoogleSearchConsole(env, user.email));
route('POST', '/api/marketing/google/analytics', async ({ env, user }) => readGoogleAnalytics(env, user.email));
route('POST', '/api/marketing/campaigns', async ({ env, body }) => createCampaign(env, body));
route('POST', '/api/marketing/campaigns/:id/status', async ({ env, params, body }) => updateCampaignStatus(env, params.id, body));
route('POST', '/api/marketing/:id/schedule', async ({ env, params, body }) => scheduleContent(env, params.id, body));
route('POST', '/api/marketing/:id/metrics', async ({ env, params, body }) => recordMarketingMetrics(env, { ...body, contentId: params.id }));
route('POST', '/api/marketing/:id/posted', async ({ env, params, body }) => markMarketingPosted(env, params.id, body));
route('POST', '/api/marketing/:id/cancel', async ({ env, params }) => {
  const r = await run(env, "UPDATE marketing_publications SET status='cancelled',updated_at=? WHERE content_id=? AND status IN ('scheduled','manual_required')", now(), params.id);
  if (!r.meta.changes) fail(409, 'No scheduled publication can be cancelled');
  await env.DB.batch([q(env, 'UPDATE marketing_content SET scheduled_at=NULL WHERE id=?', params.id), auditStmt(env, 'owner', 'marketing.publication.cancelled', params.id)]);
  return { ok: true };
});
route('POST', '/api/marketing/metrics', async ({ env, body }) => recordMarketingMetrics(env, body));
route('POST', '/api/marketing/report', async ({ env }) => createWeeklyMarketingReport(env));
route('POST', '/api/approvals/:id', async ({ env, params, body }) => {
  if (typeof body.approve !== 'boolean') fail(400, 'approve must be true or false');
  await decide(env, params.id, body.approve, body);
  return { ok: true };
});
route('GET', '/api/cycle/steps', async () => ({ steps: Object.keys(STEPS) }));
// The dashboard calls one step per request so each stays within free-plan limits.
route('POST', '/api/cycle/:step', async ({ env, params }) => runStep(env, params.step, 'owner'));
route('POST', '/api/agents/:id', async ({ env, params, body }) => {
  await env.DB.batch([q(env, 'UPDATE agents SET enabled=? WHERE code=?', body.enabled === true ? 1 : 0, params.id), auditStmt(env, 'owner', 'agent.toggled', `${params.id} ${body.enabled === true}`)]);
  return { ok: true };
});
route('GET', '/api/agent-health', async ({ env }) => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const agents = await all(env, `SELECT a.code,a.name,a.enabled,a.last_run_at,a.last_result,
    SUM(CASE WHEN t.created_at >= ? AND t.status='done' THEN 1 ELSE 0 END) AS completed_24h,
    SUM(CASE WHEN t.created_at >= ? AND t.status='failed' THEN 1 ELSE 0 END) AS failed_24h,
    SUM(CASE WHEN t.created_at >= ? AND t.status='skipped' THEN 1 ELSE 0 END) AS skipped_24h
    FROM agents a LEFT JOIN agent_tasks t ON t.agent_code=a.code
    GROUP BY a.code,a.name,a.enabled,a.last_run_at,a.last_result ORDER BY a.name`, since, since, since);
  const recentTasks = await all(env, `SELECT id,agent_code,summary,status,created_at FROM agent_tasks ORDER BY created_at DESC LIMIT 30`);
  return { windowHours: 24, agents, recentTasks };
});
route('GET', '/api/agent-queue', async ({ env }) => agentQueueSnapshot(env));
route('POST', '/api/agent-queue/process', async ({ env }) => processAgentQueue(env, 'owner'));
route('GET', '/api/business-reports', async ({ env }) => ({ reports: await all(env, 'SELECT report_date,report_json,created_at FROM daily_business_reports ORDER BY report_date DESC LIMIT 30') }));
route('POST', '/api/business-reports/daily', async ({ env }) => createDailyBusinessReport(env));
route('GET', '/api/operational-alerts', async ({ env }) => listOperationalAlerts(env));
route('POST', '/api/operational-alerts/:id/resolve', async ({ env, params }) => {
  if (!await resolveOperationalAlert(env, params.id)) fail(404, 'That operational alert is already resolved or unavailable');
  return { ok: true };
});

route('POST', '/api/emergency-stop', async ({ env, body }) => {
  const on = body.on === true;
  await env.DB.batch([q(env, "UPDATE settings SET value=? WHERE key='emergency_stop'", on ? '1' : '0'), auditStmt(env, 'owner', on ? 'emergency_stop.on' : 'emergency_stop.off')]);
  return { stopped: on };
});
route('GET', '/api/settings', async ({ env }) => ({ settings: await L.getSettings(env), services: SERVICES, hostingPlans: HOSTING_PLANS, discordBot: !!env.DISCORD_BOT_TOKEN, ai: { connected: (env.AI && env.ALLOW_CLOUDFLARE_AI === '1') || (env.ALLOW_PAID_AI === '1' && env.EXTERNAL_AI_ENABLED === '1' && (!!env.GROQ_API_KEY || !!env.GEMINI_API_KEY)), usedToday: await callsToday(env), dailyLimit: dailyLimit(env), ...await providerStatus(env) } }));
route('POST', '/api/ai/test', async ({ env }) => {
  await notStopped(env);
  const result = await askDetailed(env, 'Set "text" to the single word: ready', {}, { text: { type: 'string' } });
  if (!result.output) fail(502, result.reason || 'No AI provider returned a response.');
  return { ok: true, text: result.output.text || '', provider: result.provider, model: result.model };
});
const SETTINGS = ['ai_enabled', 'hot_score', 'business_name', 'legal_name', 'business_address', 'contact_email', 'bank_account_name', 'bank_sort_code', 'bank_account_number', 'paypal_note', 'site_url'];
route('POST', '/api/settings', async ({ env, body }) => {
  const current = await L.getSettings(env), changes = {};
  for (const key of SETTINGS) {
    if (!(key in (body.changes || {}))) continue;
    let v = text(body.changes[key], key, { max: 500, multiline: key === 'business_address' });
    if (['stripe_link', 'site_url'].includes(key)) v = L.httpsUrl(v, key);
    if (key === 'contact_email') v = email(v, false);
    if (key === 'ai_enabled' && !['0', '1'].includes(v)) fail(400, 'AI writing must be 1 (on) or 0 (off)');
    if (key === 'hot_score' && !(/^\d{1,3}$/.test(v) && Number(v) <= 100)) fail(400, 'Hot score must be 0 to 100');
    if (v !== current[key]) changes[key] = v;
  }
  if (!Object.keys(changes).length) fail(400, 'Nothing changed');
  const r = await approvalStmt(env, 'setting_change', 'settings', `Change settings: ${Object.keys(changes).join(', ')}`, { changes }).run();
  if (!r.meta.changes) fail(409, 'Approve or reject the pending settings change first');
  return { ok: true };
});

async function serveHostedSite(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  const url = new URL(request.url);
  const isPathHost = url.pathname.startsWith('/hosted/');
  let site, path;
  if (isPathHost) {
    const segments = url.pathname.split('/');
    const slug = segments[2] || '';
    if (!/^[a-z0-9-]+$/i.test(slug)) return new Response('Not found', { status: 404 });
    site = await one(env, `SELECT hs.project_id,hs.status,hs.plan_code,sub.status AS subscription_status,sub.grace_until
      FROM hosted_sites hs LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id WHERE hs.slug=?`, slug.toLowerCase());
    try { path = segments.slice(3).map(decodeURIComponent).join('/') || 'index.html'; }
    catch { return new Response('Not found', { status: 404 }); }
  } else {
    site = await one(env, `SELECT hs.project_id,hs.status,hs.plan_code,sub.status AS subscription_status,sub.grace_until
      FROM hosted_sites hs LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id
      WHERE hs.custom_domain=? AND hs.custom_domain_status='active'`, url.hostname.toLowerCase());
    if (!site) return null;
    try { path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent).join('/') || 'index.html'; }
    catch { return new Response('Not found', { status: 404 }); }
  }
  if (path.endsWith('/')) path += 'index.html';
  if (!path || !isPublicSiteFile(path) || path.split('/').some((part) => !part || part === '.' || part === '..') || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(path)) return new Response('Not found', { status: 404 });
  const billingActive = site?.plan_code === 'free'
    || ['active', 'trialing'].includes(site?.subscription_status)
    || (site?.subscription_status === 'past_due' && site?.grace_until && site.grace_until > now());
  // Custom domains are a Business/Premium feature. Keep the mapping intact on
  // downgrade, but stop serving it until the site returns to an eligible plan.
  const customDomainEligible = isPathHost || ['business', 'premium'].includes(site?.plan_code);
  if (!site || site.status !== 'active' || !billingActive || !customDomainEligible) return new Response('Website unavailable', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const hostingPlan = HOSTING_PLANS.find((candidate) => candidate.code === site.plan_code);
  if (hostingPlan) {
    const usage = await one(env, `SELECT COUNT(*) AS files,
      COALESCE(SUM(length(CAST(content AS BLOB))),0) AS bytes
      FROM deliverables WHERE project_id=?`, site.project_id);
    if (!usage || usage.files > hostingPlan.maxFiles || usage.bytes > hostingPlan.maxBytes) {
      return new Response('Website exceeds its hosting plan limits', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  const file = await one(env, 'SELECT content FROM deliverables WHERE project_id=? AND path=?', site.project_id, path);
  if (!file) return new Response('Not found', { status: 404 });
  const ext = path.split('.').pop().toLowerCase();
  const types = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', xml: 'application/xml; charset=utf-8' };
  const headers = {
    'Content-Type': types[ext] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=60',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "default-src 'self' https: data:; script-src 'self' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  };
  // Path-based customer sites share the Workers hostname with the dashboard
  // and API. Give each document an opaque origin so customer JavaScript cannot
  // act with Fox Digital's same-origin privileges or read owner-facing data.
  if (isPathHost && ['html', 'svg', 'xml'].includes(ext)) headers['Content-Security-Policy'] += '; sandbox allow-scripts allow-forms allow-popups';
  return new Response(request.method === 'HEAD' ? null : file.content, { headers });
}

// ---------------- entry ----------------
function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const h = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Origin' };
  if (origin && allowed.includes(origin)) Object.assign(h, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400' });
  return h;
}

function withSecurityHeaders(response, request) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Permitted-Cross-Domain-Policies', 'none');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const url = new URL(request.url);
  // Restrict device APIs on the Fox Digital dashboard/API, but do not break
  // legitimate customer sites hosted on their own custom domains.
  if (url.hostname === 'foxdigital.pages.dev' || url.hostname.endsWith('.workers.dev')) {
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
  if (url.protocol === 'https:') headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (url.pathname.startsWith('/api/')) headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function appendAuthCookie(response, token) {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', authCookieHeader(token));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    const requestUrl = new URL(request.url);
    if (requestUrl.pathname.startsWith('/hosted/')) return withSecurityHeaders(await serveHostedSite(request, env), request);
    if (!requestUrl.hostname.endsWith('.workers.dev') && !requestUrl.pathname.startsWith('/api/')) { const hosted = await serveHostedSite(request, env); if (hosted) return withSecurityHeaders(hosted, request); }
    if (requestUrl.pathname === '/api/stripe/webhook') return withSecurityHeaders(await handleStripeWebhook(request, env, ctx), request);
    if (requestUrl.pathname === '/api/discord/interactions') {
      if (request.method !== 'POST') return withSecurityHeaders(new Response('Method not allowed', { status: 405 }), request);
      return withSecurityHeaders(await handleDiscordInteraction(request, env, ctx), request);
    }
    const headers = corsHeaders(request, env);
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
    try {
      if (request.method === 'OPTIONS') return withSecurityHeaders(new Response(null, { status: 204, headers }), request);
      const url = new URL(request.url);
      let match;
      const r = routes.find((x) => x.method === request.method && (match = url.pathname.match(x.re)));
      if (!r) { if (url.pathname.startsWith('/api/')) return withSecurityHeaders(json({ error: 'Not found' }, 404), request); if (env.ASSETS) return withSecurityHeaders(await env.ASSETS.fetch(request), request); return withSecurityHeaders(json({ error: 'Not found' }, 404), request); }
      const ctx = { env, request, url, params: match.groups || {}, body: {} };
      if (!r.open) {
        const cookieToken = readAuthCookie(request);
        const bearerToken = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] || null;
        const token = cookieToken || bearerToken;
        if (!token) fail(401, 'Please sign in');
        ctx.tokenHash = await L.sha256(token);
        ctx.legacyBearer = !cookieToken && !!bearerToken;
        if (cookieToken && request.method === 'POST') assertSameOrigin(request);
        ctx.user = await one(env, 'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?', ctx.tokenHash, now()) || fail(401, 'Please sign in');
      }
      if (request.method === 'POST') {
        // Requiring JSON blocks cross-site form posts.
        if (!request.headers.get('content-type')?.startsWith('application/json')) fail(415, 'Send JSON');
        const raw = await request.text();
        if (raw.length > 250_000) fail(413, 'Request is too large');
        try { ctx.body = JSON.parse(raw || '{}'); } catch { fail(400, 'Invalid JSON'); }
        if (!ctx.body || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) fail(400, 'Invalid request');
      }
      const output = await r.handler(ctx);
      let response = output instanceof Response ? output : json(output);
      if (ctx.legacyBearer && !url.pathname.startsWith('/api/auth/')) response = appendAuthCookie(response, request.headers.get('authorization').slice(7));
      return withSecurityHeaders(response, request);
    } catch (e) {
      if (e instanceof L.HttpError && /^\/api\/marketing\/google\//.test(requestUrl.pathname) && e.status >= 403) {
        console.error('Google integration check failed');
        await recordOperationalAlert(env, 'integration_failure');
      }
      if (e instanceof L.HttpError) return withSecurityHeaders(json({ error: e.message }, e.status), request);
      console.error(e);
      const detail = String(e?.message || '');
      await recordOperationalAlert(env, /database|sqlite|D1|SQLITE/i.test(detail) ? 'database_error' : 'api_error');
      return withSecurityHeaders(json({ error: 'Something went wrong' }, 500), request); // never leak internals
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        await expireHostingGrace(env);
        await retryCheckoutFulfilment(env, ctx);
        await processDueMarketing(env, 'cron');
        const scheduledAt = new Date(event.scheduledTime).toISOString();
        const scheduleDate = new Date(scheduledAt);
        if (!await L.isStopped(env) && scheduleDate.getUTCDay() === 1 && scheduleDate.getUTCHours() === 6 && scheduleDate.getUTCMinutes() === 0) await createWeeklyMarketingReport(env);
        const minute = new Date(event.scheduledTime).getUTCMinutes();
        if (minute === 0) await enqueueAgentSteps(env, SCHEDULED_STEPS, scheduledAt);
        await processAgentQueue(env, 'cron');
        // Daily aggregates run after the finance queue slot, avoiding the lead-research query peak at :00.
        if (!await L.isStopped(env) && scheduleDate.getUTCHours() === 6 && minute === 27) await createDailyBusinessReport(env, scheduledAt.slice(0, 10));
      } catch (error) {
        console.error('Scheduled business job failed', error);
        await recordOperationalAlert(env, 'scheduled_job');
        throw error;
      }
    })());
  },
};
