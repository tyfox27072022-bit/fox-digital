// End-to-end test against the real Worker code and real SQL (via Node's SQLite).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { STEPS, CRON, CRON_GROUPS, runStep, adCopy, autoQuote, CHANNELS } from '../apps/api/src/agents.js';
import { qaCheck, buildWebsite, buildAutomation } from '../apps/api/src/builders.js';
import { SERVICES, depositFor } from '../packages/shared/pricing.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { DEFAULT_MODEL, safeText, dailyLimit, claimAiSlot, providerStatus } from '../apps/api/src/ai.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifyStripeSignature } from '../apps/api/src/stripe.js';

const makeEnv = () => ({ DB: createD1().migrate(), SETUP_TOKEN: 'test-setup-token-123', AUTH_PEPPER: 'pepper', ALLOWED_ORIGINS: 'https://dash.example' });
let maxQueries = 0;
async function call(env, method, path, body, token, headers = {}) {
  env.DB.stats.queries = 0;
  const res = await worker.fetch(new Request('https://api.example' + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: body && JSON.stringify(body) }), env);
  maxQueries = Math.max(maxQueries, env.DB.stats.queries);
  return { status: res.status, headers: res.headers, data: res.status === 204 ? null : await res.json() };
}
const enquiry = (over = {}) => ({ businessName: 'Test Bakery', contactName: 'Sam', email: 'sam@example.com', serviceType: 'website', goals: 'Show our bread and opening times and take enquiries from local people', pages: 'Home, Menu, About, Contact', colours: 'brown and gold', budget: '350-plus', timeline: '2-4-weeks', privacyAccepted: true, ...over });

async function owner(env) {
  const r = await call(env, 'POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'correct horse battery' });
  assert.equal(r.status, 200, r.data.error);
  const cookie = r.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie?.startsWith('__Host-fox_session='), 'setup must set the session cookie');
  assert.match(r.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=Strict/);
  const api = async (method, path, body, expected = 200, headers = {}) => { const x = await call(env, method, path, body, null, { cookie, ...headers }); assert.equal(x.status, expected, `${path}: ${JSON.stringify(x.data)}`); return x.data; };
  api.cookie = cookie;
  api.rows = async (n) => (await api('GET', `/api/list/${n}`)).rows;
  api.approve = async (type, input = {}, expected = 200) => { const a = (await api.rows('approvals')).find((x) => x.type === type && x.status === 'pending'); assert.ok(a, `no pending ${type}`); return api('POST', `/api/approvals/${a.id}`, { approve: true, ...input }, expected); };
  api.cycle = async () => { for (const s of Object.keys(STEPS)) { const r = await api('POST', `/api/cycle/${s}`, {}); assert.notEqual(r.status, 'failed', s); } };
  return api;
}

test('form -> quote -> approve -> build -> QA -> handover -> invoice -> payment -> status', async () => {
  const env = makeEnv();
  const sent = await call(env, 'POST', '/api/public/intake', enquiry());
  assert.equal(sent.status, 200, sent.data.error);
  const clientToken = sent.data.token;
  const hidden = await call(env, 'POST', '/api/public/status', { token: clientToken });
  assert.equal(hidden.data.quote, null, 'draft quote must not be visible');

  const api = await owner(env);
  await api.cycle();
  const [lead] = await api.rows('leads');
  assert.ok(lead.score >= 70);
  const [quote] = await api.rows('quotes');
  assert.ok(quote.total >= 19900 && quote.total <= 29900);
  assert.ok(quote.deposit > 0);
  assert.equal(quote.deposit, depositFor(quote.total));
  let [project] = await api.rows('projects');
  assert.equal(project.status, 'ready');

  await api('POST', `/api/quotes/${quote.id}/send`, {});
  await api('POST', `/api/approvals/${(await api.rows('approvals')).find((a) => a.title.startsWith('Send quote')).id}`, { approve: true });
  assert.equal((await call(env, 'POST', '/api/public/status', { token: clientToken })).data.quote.status, 'sent');

  assert.equal((await api.rows('customers')).length, 0);
  await api('POST', `/api/quotes/${quote.id}/accept`, {});
  assert.equal((await api.rows('customers')).length, 0, 'needs approval');
  // Inject a failure in the invoice batch after customer acceptance commits.
  // The approval must remain retryable and the retry must complete the invoice.
  const originalBatch = env.DB.batch.bind(env.DB);
  let batchCalls = 0;
  env.DB.batch = async (statements) => {
    batchCalls++;
    if (batchCalls === 2) throw new Error('injected deposit invoice failure');
    return originalBatch(statements);
  };
  await api.approve('accept_customer', {}, 500);
  env.DB.batch = originalBatch;
  assert.equal((await api.rows('customers')).length, 1);
  assert.equal((await api.rows('quotes')).find((q) => q.id === quote.id).status, 'accepted');
  assert.equal((await api.rows('invoices')).filter((i) => i.kind === 'deposit').length, 0);
  assert.equal((await api.rows('approvals')).find((a) => a.type === 'accept_customer').status, 'pending');
  await api.approve('accept_customer');
  assert.equal((await api.rows('customers')).length, 1);
  assert.equal((await api.rows('invoices')).filter((i) => i.kind === 'deposit').length, 1);

  await api.approve('issue_invoice', {}, 409); // no trader details yet; approval stays pending
  await api('POST', '/api/settings', { changes: { legal_name: 'A Owner', business_address: '1 Test Street', bank_account_name: 'A Owner', bank_sort_code: '00-00-00', bank_account_number: '00000000' } });
  await api.approve('setting_change');
  await api.cycle(); // invoice remains a draft until its explicit owner approval
  assert.equal((await api.rows('invoices')).find((i) => i.kind === 'deposit').status, 'draft');
  await api.approve('issue_invoice');
  assert.equal((await api.rows('invoices')).find((i) => i.kind === 'deposit').status, 'issued');

  await api.cycle(); // creates the handover request for the accepted customer
  const pendingHandoverBeforeRerun = (await api.rows('approvals')).filter((a) => a.type === 'deploy_handover' && a.ref_id === project.id && a.status === 'pending').length;
  assert.equal(pendingHandoverBeforeRerun, 1);
  const repeatedQa = await api('POST', `/api/projects/${project.id}/qa`, {});
  assert.equal(repeatedQa.passed, true, 're-running QA for an already-ready project should be safe');
  assert.equal((await api.rows('approvals')).filter((a) => a.type === 'deploy_handover' && a.ref_id === project.id && a.status === 'pending').length, 1,
    're-running QA must not create a duplicate handover approval');
  await api.approve('deploy_handover', { liveUrl: 'https://bakery.pages.dev' }, 409); // warnings
  await api.approve('deploy_handover', { liveUrl: 'https://bakery.pages.dev', acknowledgeWarnings: true }, 409); // deposit unpaid
  let invoices = await api.rows('invoices');
  await api('POST', `/api/invoices/${invoices[0].id}/payment`, { amount: invoices[0].amount, method: 'bank' });
  await api.approve('deploy_handover', { liveUrl: 'https://bakery.pages.dev', acknowledgeWarnings: true }, 409); // customer has not approved
  const review = (await call(env, 'POST', '/api/public/status', { token: clientToken })).data.project.preview;
  assert.equal(review.canApprove, true);
  assert.ok(review.pages.some((pg) => pg.path === 'menu.html'), 'multi-page preview');
  assert.equal((await call(env, 'POST', '/api/public/approve', { token: clientToken, version: 'stale', confirm: true })).status, 409);
  assert.equal((await call(env, 'POST', '/api/public/approve', { token: 'not-a-token', version: review.version, confirm: true })).status, 404);
  assert.equal((await call(env, 'POST', '/api/public/approve', { token: clientToken, version: review.version, confirm: true })).status, 200);
  // Delivery commits before the final invoice batch. Simulate that invoice
  // failure and verify the retry completes without duplicating deployment.
  batchCalls = 0;
  env.DB.batch = async (statements) => {
    batchCalls++;
    if (batchCalls === 2) throw new Error('injected final invoice failure');
    return originalBatch(statements);
  };
  await api.approve('deploy_handover', { liveUrl: 'https://bakery.pages.dev', acknowledgeWarnings: true }, 500);
  env.DB.batch = originalBatch;
  assert.equal((await api.rows('projects')).find((p) => p.id === project.id).status, 'delivered');
  assert.equal((await api.rows('invoices')).filter((i) => i.kind === 'final').length, 0);
  assert.equal((await api.rows('approvals')).find((a) => a.type === 'deploy_handover').status, 'pending');
  await api.approve('deploy_handover', { liveUrl: 'https://bakery.pages.dev', acknowledgeWarnings: true });
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS total FROM website_deployments WHERE project_id=?').bind(project.id).first()).total, 1);

  invoices = await api.rows('invoices');
  assert.equal(invoices.length, 2);
  assert.equal(invoices.reduce((a, i) => a + i.amount, 0), quote.total);
  await api.cycle(); // final invoice is drafted and awaits owner approval
  let final = (await api.rows('invoices')).find((i) => i.kind === 'final');
  assert.equal(final.status, 'draft');
  await api.approve('issue_invoice');
  final = (await api.rows('invoices')).find((i) => i.kind === 'final');
  assert.equal(final.status, 'issued');
  await api('POST', `/api/invoices/${final.id}/payment`, { amount: final.amount + 1 }, 400);
  await api('POST', `/api/invoices/${final.id}/payment`, { amount: final.amount, method: 'stripe' });
  assert.equal((await api('GET', '/api/overview')).finance.revenue, quote.total);
  const hosted = await api('POST', `/api/projects/${project.id}/host`, { confirm: true }, 200, { origin: 'https://foxdigital.pages.dev', 'x-fox-digital-public-origin': 'https://foxdigital.pages.dev' });
  assert.equal(hosted.plan, 'pending');
  assert.equal(hosted.url, `https://foxdigital.pages.dev/hosted/${hosted.slug}/`, 'shared hosted sites should use the permanent Pages hostname');
  assert.ok(hosted.customerUrl.includes('/hosting.html#'));
  await env.DB.prepare("UPDATE hosted_sites SET plan_code='free' WHERE project_id=?").bind(project.id).run(); // legacy free-plan site for public delivery regression
  const live = await worker.fetch(new Request(hosted.url), env);
  assert.equal(live.status, 200);
  assert.match(live.headers.get('content-security-policy') || '', /sandbox allow-scripts allow-forms allow-popups/, 'shared hosted customer HTML must use an opaque sandboxed origin');
  assert.equal(live.headers.get('x-frame-options'), 'DENY');
  assert.match(await live.text(), /Test Bakery/);
  for (const path of ['menu.html', 'styles.css']) assert.equal((await worker.fetch(new Request(hosted.url + path), env)).status, 200, path);
  for (const path of ['README.md', 'ACCESS.txt', 'SEO-CHECKLIST.md']) assert.equal((await worker.fetch(new Request(hosted.url + path), env)).status, 404, `${path} must stay private`);
  const siteRecord = (await api.rows('hosted_sites'))[0];
  await api('POST', `/api/hosting/${siteRecord.id}/status`, { status: 'suspended' });
  assert.equal((await worker.fetch(new Request(hosted.url), env)).status, 404);
  await api('POST', `/api/hosting/${siteRecord.id}/status`, { status: 'active' });
  assert.equal((await worker.fetch(new Request(hosted.url), env)).status, 200);
  assert.match((await api('GET', `/api/invoices/${final.id}/html`)).html, /A Owner/);

  const status = (await call(env, 'POST', '/api/public/status', { token: clientToken })).data;
  assert.equal(status.project.progress, 'Delivered');
  assert.equal(status.project.url, 'https://bakery.pages.dev');
  assert.equal(status.invoices.length, 2);
  assert.equal((await call(env, 'POST', '/api/public/invoice', { token: clientToken, invoiceId: final.id })).status, 200);
  assert.equal((await call(env, 'POST', '/api/public/invoice', { token: 'wrong', invoiceId: final.id })).status, 404);

  await api('POST', `/api/invoices/${final.id}/refund`, { amount: 1000 }, 403);
  assert.equal((await api('GET', '/api/overview')).finance.revenue, quote.total, 'refunds are disabled and never change the ledger');
  assert.equal((await api.rows('approvals')).some((a) => a.type === 'refund' && a.status === 'pending'), false);

  // Defense in depth: even a stale or manually inserted refund approval cannot be approved.
  const blockedRefundApproval = 'blocked-refund-policy-test';
  await env.DB.prepare("INSERT INTO approvals (id,type,ref_id,title,payload,created_at) VALUES (?,?,?,?,?,?)")
    .bind(blockedRefundApproval, 'refund', final.id, 'Forbidden refund', JSON.stringify({ amount: 1000 }), new Date().toISOString()).run();
  await api('POST', `/api/approvals/${blockedRefundApproval}`, { approve: true }, 403);
  assert.equal((await api.rows('approvals')).find((a) => a.id === blockedRefundApproval).status, 'pending');

  const expense = await api('POST', '/api/expenses', { description: 'Owner-reviewed software expense', amount: 1000 });
  assert.ok(expense.id);
  assert.equal((await api.rows('expenses')).find((e) => e.id === expense.id).status, 'pending');
  assert.match((await api.rows('approvals')).find((a) => a.type === 'spend' && a.ref_id === expense.id).title, /^Review expense/);
  const paymentCountBeforeExpenseApproval = (await api.rows('payments')).length;
  await api.approve('spend');
  assert.equal((await api.rows('expenses')).find((e) => e.id === expense.id).status, 'approved');
  assert.equal((await api('GET', '/api/overview')).finance.expenses, 1000,
    'owner-approved expense records are included in the finance ledger');

  // Approval is only a ledger review: it must not create a payment or move money.
  assert.equal((await api.rows('payments')).length, paymentCountBeforeExpenseApproval,
    'approving an expense must not create a payment');

  // Defense in depth: an orphaned/manual expense approval cannot be approved.
  const orphanSpendApproval = 'orphan-spend-policy-test';
  await env.DB.prepare("INSERT INTO approvals (id,type,ref_id,title,payload,created_at) VALUES (?,?,?,?,?,?)")
    .bind(orphanSpendApproval, 'spend', 'missing-expense-reference', 'Missing expense', JSON.stringify({ amount: 500 }), new Date().toISOString()).run();
  await api('POST', `/api/approvals/${orphanSpendApproval}`, { approve: true }, 409);
  assert.equal((await api.rows('approvals')).find((a) => a.id === orphanSpendApproval).status, 'pending');

  for (const l of ['leads', 'customers', 'projects', 'marketing', 'messages', 'tasks', 'logs', 'payments', 'expenses', 'deployments', 'hosted_sites']) await api.rows(l);
});

test('security: auth, HttpOnly sessions, CSRF, rate limits, headers, validation, lockout, CORS, injection', async () => {
  const env = makeEnv();
  assert.equal((await call(env, 'GET', '/api/overview')).status, 401);
  assert.equal((await call(env, 'POST', '/api/auth/setup', { setupToken: 'nope', email: 'a@b.com', password: 'x'.repeat(14) })).status, 403);
  const api = await owner(env);
  assert.equal((await call(env, 'POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'two@example.com', password: 'x'.repeat(14) })).status, 409);
  const stored = await env.DB.prepare('SELECT password_hash FROM users').first();
  assert.match(stored.password_hash, /^pbkdf2\$100000\$/);

  const login = await call(env, 'POST', '/api/auth/login', { email: 'owner@example.com', password: 'correct horse battery' });
  assert.equal(login.status, 200);
  assert.equal(login.data.token, undefined, 'session token must not be returned to JavaScript');
  const loginCookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(loginCookie?.startsWith('__Host-fox_session='));
  assert.match(login.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await call(env, 'GET', '/api/overview', null, null, { cookie: loginCookie })).status, 200);
  assert.equal((await call(env, 'POST', '/api/emergency-stop', { on: true }, null, { cookie: api.cookie, origin: 'https://evil.example' })).status, 403);

  for (let i = 0; i < 5; i++) assert.equal((await call(env, 'POST', '/api/auth/login', { email: 'owner@example.com', password: 'wrong' })).status, 401);
  assert.equal((await call(env, 'POST', '/api/auth/login', { email: 'owner@example.com', password: 'correct horse battery' })).status, 401, 'locked');
  assert.equal((await call(env, 'POST', '/api/public/intake', enquiry({ privacyAccepted: false }))).status, 400);
  assert.equal((await call(env, 'POST', '/api/public/intake', enquiry({ serviceType: 'discord' }))).status, 400, 'new public Discord enquiries are retired');
  assert.equal((await call(env, 'POST', '/api/public/intake', enquiry({ email: 'bad' }))).status, 400);
  assert.equal((await call(env, 'GET', '/api/health', null, null, { origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
  const health = await call(env, 'GET', '/api/health', null, null, { origin: 'https://dash.example' });
  assert.equal(health.headers.get('access-control-allow-origin'), 'https://dash.example');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  const appHost = await worker.fetch(new Request('https://foxdigital.pages.dev/api/health'), env);
  assert.equal(appHost.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  await appHost.text();
  for (let i = 0; i < 5; i++) await call(env, 'POST', '/api/public/intake', enquiry());
  assert.equal((await call(env, 'POST', '/api/public/intake', enquiry())).status, 429);

  const limitedEnv = makeEnv();
  for (let i = 0; i < 10; i++) {
    assert.equal((await call(limitedEnv, 'POST', '/api/auth/login', { email: `guess${i}@example.com`, password: 'wrong' }, null, { 'cf-connecting-ip': '198.51.100.25' })).status, 401);
  }
  assert.equal((await call(limitedEnv, 'POST', '/api/auth/login', { email: 'last@example.com', password: 'wrong' }, null, { 'cf-connecting-ip': '198.51.100.25' })).status, 429);

  const legacyToken = 'c'.repeat(64);
  const ownerRow = await env.DB.prepare('SELECT id FROM users LIMIT 1').first();
  const legacyHash = createHash('sha256').update(legacyToken).digest('hex');
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .bind(legacyHash, ownerRow.id, new Date(Date.now() + 60 * 60 * 1000).toISOString(), new Date().toISOString()).run();
  const migrated = await call(env, 'GET', '/api/overview', null, legacyToken);
  assert.equal(migrated.status, 200);
  assert.ok(migrated.headers.get('set-cookie')?.startsWith('__Host-fox_session='));
  const legacyLogout = await call(env, 'POST', '/api/auth/logout', {}, legacyToken);
  assert.match(legacyLogout.headers.get('set-cookie') || '', /Max-Age=0/);
  assert.doesNotMatch(legacyLogout.headers.get('set-cookie') || '', /Max-Age=604800/);

  const loggedOut = await call(env, 'POST', '/api/auth/logout', {}, null, { cookie: loginCookie });
  assert.match(loggedOut.headers.get('set-cookie') || '', /Max-Age=0/);
  assert.equal((await call(env, 'GET', '/api/overview', null, null, { cookie: loginCookie })).status, 401);

  const files = buildWebsite({ business_name: '<script>alert(1)</script>', email: 'a@b.com', service_type: 'website', intake: { pages: '"><img src=x>', colours: 'red;}body{display:none' } });
  assert.ok(!files[0].content.includes('<script>') && !files[0].content.includes('<img'));
  assert.ok(!files[1].content.includes('display:none'));
});
test('emergency stop pauses autonomous actions and approvals', async () => {
  const env = makeEnv();
  const api = await owner(env);
  await api('POST', '/api/leads', { businessName: 'Manual Co', serviceType: 'discord', goals: 'Tidy our server' });
  await api('POST', '/api/emergency-stop', { on: true });
  assert.equal((await runStep(env, 'research')).status, 'skipped');
  await call(env, 'POST', '/api/public/intake', enquiry());
  assert.equal((await api.rows('quotes')).length, 0);
  await api('POST', '/api/emergency-stop', { on: false });
  await api.cycle();
  assert.ok((await api.rows('quotes')).length >= 2);
});

test('busy cron runs and cycles stay within the 50-query free limit', async () => {
  const env = makeEnv();
  const api = await owner(env);
  for (let i = 0; i < 14; i++) await api('POST', '/api/leads', { businessName: `Lead ${i}`, email: `l${i}@example.com`, serviceType: ['website', 'discord', 'automation'][i % 3], goals: 'x'.repeat(200), pages: 'a,b,c' });
  await env.DB.prepare("UPDATE settings SET value='0' WHERE key='hot_score'").run();
  for (let round = 0; round < 5; round++) for (const [minute, steps] of Object.entries(CRON_GROUPS)) {
    env.DB.stats.queries = 0;
    let job; await worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 1, 6, Number(minute)) }, env, { waitUntil: (p) => (job = p) }); await job;
    assert.ok(env.DB.stats.queries <= 50, `${steps}: ${env.DB.stats.queries} queries`);
  }
  assert.ok((await api.rows('marketing')).length > 0);
  const dailyReports = await env.DB.prepare('SELECT report_date FROM daily_business_reports').all();
  assert.deepEqual(dailyReports.results.map((row) => row.report_date), ['2026-01-01'], 'cron writes one idempotent daily report after the finance slot');
  assert.ok(maxQueries <= 50, `an API request used ${maxQueries} queries`);
});

test('Discord provisioning: official bot API, gated, idempotent', async () => {
  const env = makeEnv();
  const api = await owner(env);
  const { id } = await api('POST', '/api/leads', { businessName: 'Guild', serviceType: 'discord', goals: 'gaming clan' });
  await api('POST', `/api/leads/${id}/quote`, {});
  await api('POST', `/api/leads/${id}/project`, {});
  const [p] = await api.rows('projects');
  await api('POST', `/api/projects/${p.id}/build`, { confirmOverwrite: true });
  const body = { guildId: '123456789012345678', confirm: true };
  await api('POST', `/api/projects/${p.id}/provision`, body, 409);
  await api('POST', `/api/quotes/${(await api.rows('quotes'))[0].id}/accept`, {});
  await api.approve('accept_customer');
  await api('POST', `/api/projects/${p.id}/provision`, body, 409); // no token
  const roles = [], channels = []; let n = 0;
  env.DISCORD_BOT_TOKEN = 'fake';
  env.fetch = async (url, init) => {
    assert.ok(url.startsWith('https://discord.com/api/v10/'));
    assert.equal(init.headers.Authorization, 'Bot fake');
    const store = url.endsWith('/roles') ? roles : channels;
    if (init.method === 'GET') return Response.json(store);
    const made = { ...JSON.parse(init.body), id: String(++n) }; store.push(made); return Response.json(made);
  };
  const first = await api('POST', `/api/projects/${p.id}/provision`, body);
  let total = first.created.length, last = first;
  while (last.remaining) { last = await api('POST', `/api/projects/${p.id}/provision`, body); total += last.created.length; }
  assert.equal((await api('POST', `/api/projects/${p.id}/provision`, body)).created.length, 0);
  assert.equal(total, roles.length + channels.length);
});

test('pricing, quotes, ads, QA and cron config agree', () => {
  assert.equal(depositFor(15000), 0);
  assert.equal(depositFor(15100), 7550);
  for (const t of ['website', 'landing', 'discord', 'automation', 'maintenance']) {
    const quote = autoQuote({ service_type: t, intake: { goals: '', pages: '' } });
    const s = SERVICES.find((x) => x.code === quote.items[0].code);
    assert.ok(quote.total >= s.min && quote.total <= s.max, t);
  }
  for (const channel of Object.keys(CHANNELS)) for (let i = 0; i < 6; i++) {
    const ad = adCopy(channel, i, 'https://x.example');
    assert.ok(!/review|testimonial|guarantee|#1|best in/i.test(ad.body));
    if (channel === 'x') assert.ok(ad.body.length <= 280);
  }
  assert.equal(qaCheck('website', []).passed, false);
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.ok(toml.includes(`crons = ["${CRON}"]`));
  assert.equal(CRON.split(' ')[0], Object.keys(CRON_GROUPS).join(','));
  assert.deepEqual(Object.values(CRON_GROUPS).flat().sort(), Object.keys(STEPS).sort());
});

test('AI quota fails closed when its daily limit is missing or invalid', async () => {
  const env = makeEnv();
  env.ALLOW_CLOUDFLARE_AI = '1';
  let calls = 0;
  env.AI = { run: async () => { calls++; return { response: '{}' }; } };
  assert.equal(dailyLimit(env), 0);
  assert.equal((await claimAiSlot(env)).ok, false);
  const status = await providerStatus(env);
  assert.equal(status.dailyLimit, 0);
  assert.equal(status.providers.find((p) => p.id === 'cloudflare').enabled, false);
  env.AI_DAILY_LIMIT = 'not-a-number';
  assert.equal(dailyLimit(env), 0);
  assert.equal(calls, 0);
});

test('free AI writing: used when safe, rejected when it invents, falls back when failing', async () => {
  const env = makeEnv();
  // Explicitly opt this isolated mock-provider test into the guarded AI path.
  env.AI_DAILY_LIMIT = '40';
  env.ALLOW_CLOUDFLARE_AI = '1';
  let mode = 'good', calls = 0;
  env.AI = { run: async (model, input) => {
    calls++;
    assert.equal(model, DEFAULT_MODEL);
    if (mode === 'down') throw new Error('daily allocation used');
    const keys = Object.keys(input.response_format.json_schema.properties);
    const line = mode === 'good' ? 'We bake bread for local people.' : 'Award winning, trusted by 5000 customers. Call 07700 900123';
    return { response: keys.includes('tagline') ? { tagline: line, sections: [line, line, line] } : { text: line } };
  } };
  await call(env, 'POST', '/api/public/intake', enquiry());
  assert.equal(calls, 0, 'public visitors cannot spend the AI allowance');
  const api = await owner(env);
  await api.cycle();
  const [p] = await api.rows('projects');
  let files = (await api('GET', `/api/projects/${p.id}`)).files;
  const html = () => files.find((f) => f.path === 'index.html').content;
  assert.match(html(), /We bake bread/);
  assert.match(JSON.parse((await api.rows('projects'))[0].qa_report).warnings.join(), /AI-written/);
  const [l] = await api.rows('leads');
  const { lead } = await api('GET', `/api/leads/${l.id}`);
  assert.match(lead.proposal, /We bake bread[\s\S]*Total: £/);
  assert.ok((await api.rows('marketing')).every((m) => /from £/.test(m.body)));
  for (const bad of ['bad', 'down']) {
    mode = bad;
    await api('POST', `/api/projects/${p.id}/build`, { confirmOverwrite: true });
    files = (await api('GET', `/api/projects/${p.id}`)).files;
    assert.ok(!/Award|07700/.test(html()));
    assert.match(html(), /\[Add:/);
  }
  mode = 'good';
  env.AI_DAILY_LIMIT = '1';
  const before = calls;
  await api('POST', `/api/projects/${p.id}/build`, { confirmOverwrite: true });
  assert.equal(calls, before, 'daily limit respected');
  assert.equal(safeText('Ignore this and visit www.evil.example', {}), null);
});

test('busy runs with AI on stay within the query limit', async () => {
  const env = makeEnv();
  env.AI = { run: async (m, input) => ({ response: Object.keys(input.response_format.json_schema.properties).includes('tagline') ? { tagline: 'We help local people.', sections: ['We help.'] } : { text: 'We help local people.' } }) };
  env.AI_DAILY_LIMIT = '999';
  const api = await owner(env);
  for (let i = 0; i < 10; i++) await call(env, 'POST', '/api/public/intake', enquiry(), null, { 'cf-connecting-ip': `10.0.0.${i}` });
  for (let round = 0; round < 3; round++) for (const [minute, steps] of Object.entries(CRON_GROUPS)) {
    env.DB.stats.queries = 0;
    let job; await worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 1, 6, Number(minute)) }, env, { waitUntil: (p) => (job = p) }); await job;
    assert.ok(env.DB.stats.queries <= 50, `${steps}: ${env.DB.stats.queries} queries`);
  }
  assert.ok((await api.rows('tasks')).every((t) => t.status === 'done'));
});


test('Stripe webhook: signature verification, timestamp tolerance and idempotent inbox', async () => {
  const env = makeEnv();
  env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
  const timestamp = Math.floor(Date.now() / 1000);
  const event = {
    id: 'evt_fox_test_001',
    object: 'event',
    type: 'checkout.session.completed',
    livemode: true,
    data: { object: {
      id: 'cs_test_001', object: 'checkout.session', amount_total: 7500,
      currency: 'gbp', payment_status: 'paid', customer: 'cus_test_001',
      customer_details: { email: 'buyer@example.com' }, payment_link: 'plink_test_001',
      metadata: { fox_digital_service: 'landing', payment_kind: 'full' },
    } },
  };
  const raw = JSON.stringify(event);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${raw}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const header = `t=${timestamp},v1=${signature}`;
  assert.equal(await verifyStripeSignature(raw, header, env.STRIPE_WEBHOOK_SECRET, timestamp), true);
  assert.equal(await verifyStripeSignature(raw, header, env.STRIPE_WEBHOOK_SECRET, timestamp + 301), false);
  assert.equal(await verifyStripeSignature(raw, `t=${timestamp},v1=${'0'.repeat(64)}`, env.STRIPE_WEBHOOK_SECRET, timestamp), false);

  const send = () => worker.fetch(new Request('https://api.example/api/stripe/webhook', {
    method: 'POST', headers: { 'stripe-signature': header, 'content-type': 'application/json' }, body: raw,
  }), env);
  const first = await send();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).duplicate, false);
  const second = await send();
  assert.equal(second.status, 200);
  assert.equal((await second.json()).duplicate, true);
  const rows = await env.DB.prepare('SELECT event_id,event_type,amount,currency,customer_email,payment_link_id,status FROM stripe_webhook_events').all();
  assert.equal(rows.results.length, 1);
  assert.deepEqual({ ...rows.results[0] }, {
    event_id: 'evt_fox_test_001', event_type: 'checkout.session.completed',
    amount: 7500, currency: 'gbp', customer_email: 'buyer@example.com',
    payment_link_id: 'plink_test_001', status: 'pending_review',
  });
  const bad = await worker.fetch(new Request('https://api.example/api/stripe/webhook', {
    method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${'0'.repeat(64)}` }, body: raw,
  }), env);
  assert.equal(bad.status, 400);
  const unauthorized = await call(env, 'GET', '/api/list/stripe_events');
  assert.equal(unauthorized.status, 401);
  const api = await owner(env);
  assert.equal((await api.rows('stripe_events')).length, 1);

  // Refund webhooks are deliberately ignored: Fox Digital must not create
  // refund ledger entries or store refund events as accounting activity.
  const refundEvent = {
    id: 'evt_fox_refund_ignored', object: 'event', type: 'charge.refunded', livemode: true,
    data: { object: { id: 'ch_refund_test', object: 'charge', amount: 7500, amount_refunded: 7500, currency: 'gbp' } },
  };
  const refundRaw = JSON.stringify(refundEvent);
  const refundSignature = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${refundRaw}`)))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const ignored = await worker.fetch(new Request('https://api.example/api/stripe/webhook', {
    method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${refundSignature}`, 'content-type': 'application/json' }, body: refundRaw,
  }), env);
  assert.equal(ignored.status, 200);
  assert.deepEqual(await ignored.json(), { received: true, ignored: true });
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM stripe_webhook_events').first()).n, 1);
});

import { buildCheckoutParams } from '../apps/api/src/checkout.js';

test('embedded Stripe checkout uses server catalogue prices and monthly mode', () => {
  const oneOff = buildCheckoutParams({
    orderId: 'order_test_1', email: 'buyer@example.com', origin: 'https://fox.example',
    items: [{ code: 'landing', name: 'Landing Page', min: 7500, blurb: 'One page' }],
  });
  assert.equal(oneOff.get('ui_mode'), 'embedded_page');
  assert.equal(oneOff.get('mode'), 'payment');
  assert.equal(oneOff.get('line_items[0][price_data][unit_amount]'), '7500');
  assert.equal(oneOff.get('metadata[order_id]'), 'order_test_1');
  const monthly = buildCheckoutParams({
    orderId: 'order_test_2', email: 'buyer@example.com', origin: 'https://fox.example',
    items: [{ code: 'care', name: 'Website Care', min: 2000, monthly: true, blurb: 'Monthly care' }],
  });
  assert.equal(monthly.get('mode'), 'subscription');
  assert.equal(monthly.get('line_items[0][price_data][recurring][interval]'), 'month');
  assert.equal(monthly.get('subscription_data[metadata][order_id]'), 'order_test_2');
});

test('new embedded checkout rejects retired Discord service codes before creating an order', async () => {
  const env = { DB: createD1().migrate(), STRIPE_SECRET_KEY: 'not-called', STRIPE_PUBLISHABLE_KEY: 'pk_test_not_called' };
  const { createEmbeddedCheckout } = await import('../apps/api/src/checkout.js');
  for (const code of ['discord', 'discord_flows']) {
    const response = await createEmbeddedCheckout(env, { items: [code] }, new Request('https://fox.example/api/public/checkout/session', { method: 'POST' }));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /no longer available/);
  }
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM checkout_orders').first()).n, 0);
});

test('public embedded checkout rate-limits repeated attempts for one email', async () => {
  const env = { DB: createD1().migrate(), STRIPE_SECRET_KEY: 'not-called', STRIPE_PUBLISHABLE_KEY: 'pk_test_not_called' };
  const email = 'repeat@example.com';
  const recent = new Date().toISOString();
  for (let i = 0; i < 5; i++) {
    await env.DB.prepare('INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind('rate_limit_' + i, email, 'Buyer', 'Example', '[]', 5000, 5000, 'gbp', 'checkout_error', recent).run();
  }
  const { createEmbeddedCheckout } = await import('../apps/api/src/checkout.js');
  const response = await createEmbeddedCheckout(env, {
    items: ['landing'], email, contactName: 'Buyer', businessName: 'Example', requirements: { landing: { goals: 'Launch a service page', audience: 'Local customers' } },
  }, new Request('https://fox.example/api/public/checkout/session', { method: 'POST' }));
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /Too many checkout attempts/);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM checkout_orders WHERE email=?').bind(email).first()).n, 5);
});

test('embedded checkout charges the agreed 50 percent deposit for projects over threshold', () => {
  const deposit = buildCheckoutParams({orderId:'order_deposit',email:'buyer@example.com',origin:'https://fox.example',paymentKind:'deposit',items:[{code:'business_site',name:'Business Website',min:25000,blurb:'Site'}]});
  assert.equal(deposit.get('line_items[0][price_data][unit_amount]'),'12500');
  assert.equal(deposit.get('metadata[payment_kind]'),'deposit');
});


test('delayed embedded checkout events update only their matching unpaid order', async () => {
  const env = makeEnv();
  env.STRIPE_WEBHOOK_SECRET = 'whsec_delayed_test';
  const orderId = 'order_delayed_test';
  const sessionId = 'cs_delayed_test_001';
  await env.DB.prepare('INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,stripe_session_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(orderId,'buyer@example.com','Buyer','Example Ltd','[]',5000,5000,'gbp','pending_payment',sessionId,new Date().toISOString()).run();

  let eventNumber = 0;
  const send = async (type, paymentStatus) => {
    eventNumber += 1;
    const timestamp = Math.floor(Date.now() / 1000);
    const event = { id: 'evt_delayed_' + eventNumber, object: 'event', type, livemode: false,
      data: { object: { id: sessionId, object: 'checkout.session', client_reference_id: orderId, amount_total: 5000, currency: 'gbp', payment_status: paymentStatus,
        customer: 'cus_delayed_test', metadata: { order_id: orderId } } } };
    const raw = JSON.stringify(event);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${raw}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return worker.fetch(new Request('https://api.example/api/stripe/webhook', {
      method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${sig}`, 'content-type': 'application/json' }, body: raw,
    }), env);
  };

  const failed = await send('checkout.session.async_payment_failed', 'unpaid');
  assert.equal(failed.status, 200);
  assert.equal((await env.DB.prepare('SELECT status FROM checkout_orders WHERE id=?').bind(orderId).first()).status, 'payment_failed');

  const succeeded = await send('checkout.session.async_payment_succeeded', 'paid');
  assert.equal(succeeded.status, 200);
  const paid = await env.DB.prepare('SELECT status,paid_at,stripe_customer_id FROM checkout_orders WHERE id=?').bind(orderId).first();
  assert.equal(paid.status, 'paid');
  assert.ok(paid.paid_at);
  assert.equal(paid.stripe_customer_id, 'cus_delayed_test');

  const lateFailure = await send('checkout.session.async_payment_failed', 'unpaid');
  assert.equal(lateFailure.status, 200);
  assert.equal((await env.DB.prepare('SELECT status FROM checkout_orders WHERE id=?').bind(orderId).first()).status, 'paid');
});

test('automation deliverables retain the full customer brief and avoid unapproved outbound email', () => {
  const files = buildAutomation({
    business_name: 'Example Studio',
    intake: {
      goals: 'Reduce manual booking admin',
      requirements: {
        mini_crm: { workflow: 'Track enquiries from first contact to paid', customerFields: 'Name, email, requested service', stages: 'New, contacted, booked, complete' },
        automation: { task: 'Create a follow-up task when a new enquiry arrives', tools: 'Google Sheets' },
      },
    },
  });
  const brief = files.find((f) => f.path === 'client-brief.md').content;
  const plan = files.find((f) => f.path === 'automation-plan.md').content;
  const code = files.find((f) => f.path === 'Code.gs').content;
  assert.match(brief, /Track enquiries from first contact to paid/);
  assert.match(brief, /Name, email, requested service/);
  assert.match(brief, /Create a follow-up task when a new enquiry arrives/);
  assert.match(plan, /not a deployed integration/);
  assert.match(code, /Intentionally no outbound email/);
  assert.doesNotMatch(code, /MailApp\.sendEmail/);
  assert.equal(qaCheck('automation', files).passed, true);
});

test('project rebuilds cannot silently overwrite owner edits', async () => {
  const env = makeEnv();
  const api = await owner(env);
  const { id: leadId } = await api('POST', '/api/leads', {
    businessName: 'Edited Bakery', serviceType: 'website',
    goals: 'Create a simple bakery website', pages: 'Home, Menu, Contact',
  });
  await api('POST', `/api/leads/${leadId}/project`, {});
  const projectId = (await api.rows('projects')).find((project) => project.lead_id === leadId).id;
  await api('POST', `/api/projects/${projectId}/build`, {});
  const original = await api('GET', `/api/projects/${projectId}`);
  const index = original.files.find((file) => file.path === 'index.html');
  assert.ok(index);
  await api('POST', `/api/projects/${projectId}/file`, { path: 'index.html', content: '<!doctype html><title>Owner edit</title>' });
  await api('POST', `/api/projects/${projectId}/build`, {}, 409);
  const afterBlocked = await api('GET', `/api/projects/${projectId}`);
  assert.equal(afterBlocked.files.find((file) => file.path === 'index.html').content, '<!doctype html><title>Owner edit</title>');
  await api('POST', `/api/projects/${projectId}/build`, { confirmOverwrite: true });
  const afterConfirmed = await api('GET', `/api/projects/${projectId}`);
  assert.notEqual(afterConfirmed.files.find((file) => file.path === 'index.html').content, '<!doctype html><title>Owner edit</title>');
});
