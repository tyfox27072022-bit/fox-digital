import { SERVICES, depositFor, service } from '../../../packages/shared/pricing.js';
import * as L from './lib.js';
import { q, all, one, run, uid, now, addDays, fail, text, email, pence, audit, auditStmt, approvalStmt } from './lib.js';
import { parseLead, autoQuote, proposalText, scoreLead, quoteStmt, projectStmt, draftInvoice, buildProject, qaProject, runStep, financeSnapshot, STEPS, CRON_GROUPS } from './agents.js';
import { decide } from './approvals.js';
import { projectType, discordPlan } from './builders.js';
import { handleDiscordInteraction, issueDiscordOrderKeyForOwner, paidDiscordOrderKeyStatus, provision } from './discord.js';
import { invoiceHtml } from './invoice.js';
import { ask, callsToday, dailyLimit } from './ai.js';
import { createCustomerPortal, createCustomerPortalForStripeId, createInvoiceCheckout, createSiteCareCheckout, findClientByToken, handleStripeWebhook, sendOwnerPaymentNotice, stripeStatus } from './stripe.js';
import { resendReady, sendResendEmail } from './resend.js';

const routes = [];
const route = (method, path, handler, { open = false, auth = 'owner' } = {}) =>
  routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[\\w-]+)') + '$'), handler, open, auth });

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
const leadStmt = (env, lead) =>
  q(env, 'INSERT INTO leads (id, business_name, contact_name, email, service_type, source, intake, status_token_hash, ip_hash, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    lead.id, lead.business_name, lead.contact_name, lead.email, lead.service_type, lead.source, JSON.stringify(lead.intake), lead.tokenHash || null, lead.ipHash || null, now(), now());

// ---------------- public ----------------
route('GET', '/api/health', async ({ env }) => ({ ok: true, mode: env.AI ? 'free-ai' : 'templates', paidAi: false }), { open: true });

route('POST', '/api/public/intake', async ({ env, body, request }) => {
  if (body.website_url) return { ok: true }; // honeypot: silently drop bots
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
  const lead = await one(env, 'SELECT id, business_name, stage, created_at, customer_id FROM leads WHERE status_token_hash=?', hash);
  if (!lead) fail(404, 'No enquiry found for that link');
  const quote = await one(env, "SELECT items, total, deposit, status FROM quotes WHERE lead_id=? AND status IN ('sent','accepted') ORDER BY updated_at DESC LIMIT 1", lead.id);
  const project = await one(env, 'SELECT p.id, p.type, p.status, (SELECT url FROM website_deployments WHERE project_id=p.id ORDER BY created_at DESC LIMIT 1) AS url FROM projects p WHERE lead_id=?', lead.id);
  const invoices = project ? await all(env, `SELECT i.id, i.number, i.amount, i.status,
    (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid
    FROM invoices i WHERE i.project_id=? AND i.status IN ('issued','paid','refunded')`, project.id) : [];
  const care = quote?.status === 'accepted' ? JSON.parse(quote.items).find((item) => item.code === 'care') : null;
  const activeCare = lead.customer_id ? await one(env, "SELECT 1 AS active FROM stripe_subscriptions WHERE customer_id=? AND status IN ('active','trialing','past_due') LIMIT 1", lead.customer_id) : null;
  const stripeCustomer = lead.customer_id ? await one(env, 'SELECT stripe_customer_id FROM stripe_customers WHERE customer_id=?', lead.customer_id) : null;
  const progress = !project ? null : project.status === 'delivered' ? 'Delivered' : quote?.status === 'accepted' ? 'In progress' : 'Being prepared';
  return {
    business: lead.business_name, received: lead.created_at, stage: lead.stage,
    quote: quote && { ...quote, items: JSON.parse(quote.items) },
    project: project && { type: project.type, progress, url: project.status === 'delivered' ? project.url : null },
    invoices,
    siteCareAvailable: !!(project && care?.amount > 0 && lead.customer_id && !activeCare),
    siteCareAmount: care?.amount || null,
    portalAvailable: !!(stripeCustomer && activeCare),
    stripeAvailable: stripeStatus(env).ready,
  };
}, { open: true });

route('POST', '/api/public/invoice', async ({ env, body }) => {
  const hash = await L.sha256(text(body.token, 'Token', { max: 100, required: true }));
  const row = await one(env, "SELECT i.id FROM invoices i JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id WHERE l.status_token_hash=? AND i.id=? AND i.status IN ('issued','paid','refunded')", hash, text(body.invoiceId, 'Invoice', { max: 50 }));
  if (!row) fail(404, 'Invoice not found');
  return { html: await invoiceHtml(env, row.id) };
}, { open: true });

route('POST', '/api/public/invoice/checkout', async ({ env, body, request }) => {
  const token = text(body.token, 'Token', { max: 100, required: true });
  const invoiceId = text(body.invoiceId, 'Invoice', { max: 50, required: true });
  const hash = await L.sha256(token);
  const invoice = await one(env, `SELECT i.id FROM invoices i
    JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id
    WHERE l.status_token_hash=? AND i.id=? AND i.status='issued'`, hash, invoiceId);
  if (!invoice) fail(404, 'Invoice not found or not payable');
  return createInvoiceCheckout(env, invoice.id, request.url, { statusToken: token });
}, { open: true });

route('POST', '/api/public/site-care-checkout', async ({ env, body, request }) => {
  const token = text(body.token, 'Token', { max: 100, required: true });
  const client = await findClientByToken(env, token);
  if (!client?.customer_id || !client.project_id) fail(409, 'Accept a quote before setting up site care');
  const quote = await one(env, "SELECT items FROM quotes WHERE lead_id=? AND status='accepted' ORDER BY updated_at DESC LIMIT 1", client.lead_id);
  const care = quote ? JSON.parse(quote.items).find((item) => item.code === 'care') : null;
  if (!care || !Number.isSafeInteger(care.amount) || care.amount <= 0) fail(409, 'This accepted quote does not include monthly site care');
  return createSiteCareCheckout(env, { customerId: client.customer_id, projectId: client.project_id, amount: care.amount, email: client.email, token, requestUrl: request.url });
}, { open: true });

route('POST', '/api/public/stripe-portal', async ({ env, body, request }) => {
  const token = text(body.token, 'Token', { max: 100, required: true });
  const client = await findClientByToken(env, token);
  if (!client?.customer_id) fail(404, 'No customer account found for that link');
  const activeCare = await one(env, "SELECT 1 AS active FROM stripe_subscriptions WHERE customer_id=? AND status IN ('active','trialing','past_due') LIMIT 1", client.customer_id);
  if (!activeCare) fail(409, 'There is no active site care subscription to manage');
  return createCustomerPortal(env, { customerId: client.customer_id, token, requestUrl: request.url });
}, { open: true });

// ---------------- auth ----------------
const OWNER_COOKIE = '__Host-fd_owner';
const OWNER_SESSION_SECONDS = 60 * 60;
const OWNER_PIN_TTL_SECONDS = 10 * 60;

function setOwnerCookie(ctx, token) {
  ctx.responseHeaders['Set-Cookie'] = OWNER_COOKIE + '=' + token + '; Path=/; Max-Age=' + OWNER_SESSION_SECONDS + '; Secure; HttpOnly; SameSite=Strict';
}
function clearOwnerCookie(ctx) {
  ctx.responseHeaders['Set-Cookie'] = OWNER_COOKIE + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict';
}
function ownerCookie(request) {
  return readCookie(request, OWNER_COOKIE);
}
function readCookie(request, cookieName) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === cookieName) return value.join('=');
  }
  return '';
}
function assertSameOrigin(request, url) {
  if (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site') {
    fail(403, 'Please submit this request from the Fox Digital site');
  }
}
function requireOtpPepper(env) {
  if (!env.OTP_PEPPER || env.OTP_PEPPER.length < 32) fail(503, 'Email verification is not configured');
}
function requireOwnerEmailConfig(env) {
  requireOtpPepper(env);
  if (!resendReady(env) || !env.OWNER_EMAIL) fail(503, 'Owner email verification is not configured');
  try { return email(env.OWNER_EMAIL); } catch { fail(503, 'Owner email verification is not configured'); }
}
async function limitAuth(env, scope, max, seconds) {
  const windowStart = Math.floor(Date.now() / (seconds * 1000)) * seconds;
  const keyHash = await L.hmacSha256(env.OTP_PEPPER, scope);
  await run(env, 'INSERT INTO auth_rate_limits (key_hash, window_start, hits) VALUES (?,?,1) ON CONFLICT(key_hash, window_start) DO UPDATE SET hits=auth_rate_limits.hits+1', keyHash, windowStart);
  const row = await one(env, 'SELECT hits FROM auth_rate_limits WHERE key_hash=? AND window_start=?', keyHash, windowStart);
  if (row?.hits > max) fail(429, 'Too many sign-in attempts. Wait before trying again.');
  if (windowStart % 3600 < seconds) await run(env, 'DELETE FROM auth_rate_limits WHERE window_start < ?', windowStart - 3600);
}
function requestIp(request) {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}
function sixDigitPin() {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const word = new Uint32Array(1);
  do { crypto.getRandomValues(word); } while (word[0] >= limit);
  return String(word[0] % 1_000_000).padStart(6, '0');
}
async function beginOwnerVerification(ctx, user) {
  const env = ctx.env;
  const configuredEmail = requireOwnerEmailConfig(env);
  if (configuredEmail !== user.email) fail(503, 'Owner email verification is not configured for this account');
  await limitAuth(env, 'owner-code-ip:' + requestIp(ctx.request), 12, 60);
  await limitAuth(env, 'owner-code-user:' + user.id, 5, 900);
  const last = await one(env, 'SELECT id FROM auth_challenges WHERE user_id=? AND consumed_at IS NULL AND created_at>? LIMIT 1', user.id, new Date(Date.now() - 60_000).toISOString());
  if (last) fail(429, 'A sign-in code was sent recently. Wait one minute before requesting another.');
  const id = uid();
  const pin = sixDigitPin();
  const codeHash = await L.hmacSha256(env.OTP_PEPPER, id + ':' + pin);
  const issued = now();
  await env.DB.batch([
    q(env, 'UPDATE auth_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL', issued, user.id),
    q(env, 'INSERT INTO auth_challenges (id,user_id,code_hash,expires_at,created_at) VALUES (?,?,?,?,?)', id, user.id, codeHash, new Date(Date.now() + OWNER_PIN_TTL_SECONDS * 1000).toISOString(), issued),
    auditStmt(env, 'owner', 'auth.otp_requested'),
  ]);
  try {
    await sendResendEmail(env, {
      to: [configuredEmail],
      subject: 'Your Fox Digital owner sign-in code',
      text: 'Your Fox Digital owner sign-in code is ' + pin + '. It expires in 10 minutes and can only be used once. If you did not try to sign in, ignore this email.',
      html: '<p>Your Fox Digital owner sign-in code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">' + pin + '</p><p>It expires in 10 minutes and can only be used once. If you did not try to sign in, ignore this email.</p>',
      idempotencyKey: 'owner-sign-in/' + id,
    });
  } catch {
    await run(env, 'DELETE FROM auth_challenges WHERE id=? AND consumed_at IS NULL', id);
    fail(503, 'The sign-in code could not be sent. Check the email service configuration.');
  }
  return { challengeId: id, expiresInSeconds: OWNER_PIN_TTL_SECONDS };
}
async function newSession(ctx, userId) {
  const env = ctx.env;
  const token = L.randomToken();
  const expiresAt = new Date(Date.now() + OWNER_SESSION_SECONDS * 1000).toISOString();
  await env.DB.batch([
    q(env, 'DELETE FROM sessions WHERE expires_at < ?', now()),
    q(env, 'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)', await L.sha256(token), userId, expiresAt, now()),
  ]);
  setOwnerCookie(ctx, token);
  return { ok: true, expiresAt };
}
const CUSTOMER_COOKIE = '__Host-fd_customer';
const CUSTOMER_SESSION_SECONDS = 30 * 24 * 60 * 60;
function setCustomerCookie(ctx, token) {
  ctx.responseHeaders['Set-Cookie'] = CUSTOMER_COOKIE + '=' + token + '; Path=/; Max-Age=' + CUSTOMER_SESSION_SECONDS + '; Secure; HttpOnly; SameSite=Strict';
}
function clearCustomerCookie(ctx) {
  ctx.responseHeaders['Set-Cookie'] = CUSTOMER_COOKIE + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict';
}
async function newCustomerSession(ctx, accountId) {
  const token = L.randomToken();
  const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_SECONDS * 1000).toISOString();
  await ctx.env.DB.batch([
    q(ctx.env, 'DELETE FROM customer_account_sessions WHERE expires_at<?', now()),
    q(ctx.env, 'INSERT INTO customer_account_sessions (token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)', await L.sha256(token), accountId, expiresAt, now()),
  ]);
  setCustomerCookie(ctx, token);
  return { ok: true, expiresAt };
}
const strongPassword = (p) => { if (typeof p !== 'string' || p.length < 12 || p.length > 200) fail(400, 'Password must be at least 12 characters'); return p; };

route('GET', '/api/auth/state', async ({ env }) => ({ needsSetup: !(await one(env, 'SELECT 1 AS x FROM users LIMIT 1')) }), { open: true });

route('POST', '/api/auth/setup', async (ctx) => {
  const { env, body } = ctx;
  if (!env.SETUP_TOKEN || env.SETUP_TOKEN.length < 12) fail(503, 'Set the SETUP_TOKEN secret (12+ characters) first');
  if (!L.safeEqual(await L.sha256(String(body.setupToken || '')), await L.sha256(env.SETUP_TOKEN))) fail(403, 'Setup token is incorrect');
  if (await one(env, 'SELECT 1 AS x FROM users LIMIT 1')) fail(409, 'An owner account already exists');
  const addr = email(body.email), password = strongPassword(body.password), id = uid();
  if (addr !== requireOwnerEmailConfig(env)) fail(403, 'Use the configured owner email address');
  await limitAuth(env, 'owner-setup-ip:' + requestIp(ctx.request), 5, 900);
  const res = await run(env, 'INSERT INTO users (id, email, password_hash, created_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users)', id, addr, await L.hashPassword(env, password), now());
  if (!res.meta.changes) fail(409, 'An owner account already exists');
  await env.DB.batch([
    ...SERVICES.map((s) => q(env, 'INSERT OR REPLACE INTO services (code, name, min_pence, max_pence, monthly) VALUES (?,?,?,?,?)', s.code, s.name, s.min, s.max, s.monthly ? 1 : 0)),
    auditStmt(env, 'owner', 'auth.setup'),
  ]);
  const user = await one(env, 'SELECT * FROM users WHERE id=?', id);
  return beginOwnerVerification(ctx, user);
}, { open: true });

route('POST', '/api/auth/login', async (ctx) => {
  const { env, body } = ctx;
  const addr = email(body.email);
  const configuredEmail = requireOwnerEmailConfig(env);
  await limitAuth(env, 'owner-login-ip:' + requestIp(ctx.request), 20, 60);
  await limitAuth(env, 'owner-login-email:' + addr, 8, 900);
  if (addr !== configuredEmail) {
    await L.verifyPassword(env, String(body.password || '').slice(0, 200), 'pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000').catch(() => false);
    fail(401, 'Email or password is incorrect, or the account is briefly locked');
  }
  const user = await one(env, 'SELECT * FROM users WHERE email=?', addr);
  const bad = () => fail(401, 'Email or password is incorrect, or the account is briefly locked');
  if (!user || (user.locked_until && user.locked_until > now())) bad();
  if (!(await L.verifyPassword(env, String(body.password || '').slice(0, 200), user.password_hash))) {
    await env.DB.batch([
      q(env, 'UPDATE users SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins >= 4 THEN ? ELSE locked_until END WHERE id=?', addDays(15 / 1440), user.id),
      auditStmt(env, 'public', 'auth.login_failed'),
    ]);
    bad();
  }
  await env.DB.batch([q(env, 'UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?', user.id), auditStmt(env, 'owner', 'auth.password_verified')]);
  return beginOwnerVerification(ctx, user);
}, { open: true });

route('POST', '/api/auth/verify', async (ctx) => {
  const { env, body } = ctx;
  requireOwnerEmailConfig(env);
  const challengeId = text(body.challengeId, 'Challenge', { max: 50, required: true });
  const pin = text(body.pin, 'Code', { max: 6, required: true });
  if (!/^\d{6}$/.test(pin)) fail(401, 'The code is invalid or expired');
  await limitAuth(env, 'owner-verify-ip:' + requestIp(ctx.request), 30, 60);
  const challenge = await one(env, 'SELECT c.* FROM auth_challenges c JOIN users u ON u.id=c.user_id WHERE c.id=? AND c.consumed_at IS NULL AND c.expires_at>? AND c.attempts<5 AND u.role=? AND lower(u.email)=lower(?)', challengeId, now(), 'owner', email(ctx.env.OWNER_EMAIL));
  if (!challenge) fail(401, 'The code is invalid or expired');
  const supplied = await L.hmacSha256(env.OTP_PEPPER, challengeId + ':' + pin);
  if (!L.safeEqual(supplied, challenge.code_hash)) {
    await run(env, 'UPDATE auth_challenges SET attempts=attempts+1, consumed_at=CASE WHEN attempts>=4 THEN ? ELSE consumed_at END WHERE id=? AND consumed_at IS NULL', now(), challengeId);
    await audit(env, 'public', 'auth.otp_failed');
    fail(401, 'The code is invalid or expired');
  }
  const consumed = await run(env, 'UPDATE auth_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<5', now(), challengeId, now());
  if (!consumed.meta.changes) fail(401, 'The code is invalid or expired');
  await audit(env, 'owner', 'auth.login_verified');
  return newSession(ctx, challenge.user_id);
}, { open: true });

route('GET', '/api/auth/session', async ({ sessionExpiresAt }) => ({ ok: true, expiresAt: sessionExpiresAt }));
route('POST', '/api/auth/logout', async (ctx) => {
  await run(ctx.env, 'DELETE FROM sessions WHERE token_hash=?', ctx.tokenHash);
  clearOwnerCookie(ctx);
  return { ok: true };
});
route('POST', '/api/auth/password', async (ctx) => {
  const { env, body, user } = ctx;
  if (!(await L.verifyPassword(env, String(body.current || ''), user.password_hash))) fail(403, 'Current password is incorrect');
  await env.DB.batch([
    q(env, 'UPDATE users SET password_hash=? WHERE id=?', await L.hashPassword(env, strongPassword(body.next)), user.id),
    q(env, 'DELETE FROM sessions WHERE user_id=?', user.id), auditStmt(env, 'owner', 'auth.password_changed'),
  ]);
  clearOwnerCookie(ctx);
  return { ok: true };
});

// ---------------- customer accounts ----------------
route('POST', '/api/customer/auth/register', async (ctx) => {
  const { env, body, request } = ctx;
  requireOtpPepper(env);
  if (!resendReady(env)) fail(503, 'Customer email verification is not configured');
  const addr = email(body.email);
  const passwordHash = await L.hashPassword(env, strongPassword(body.password));
  await limitAuth(env, 'customer-register-ip:' + requestIp(request), 10, 60);
  await limitAuth(env, 'customer-register-email:' + addr, 5, 900);
  if (await one(env, 'SELECT 1 AS x FROM customer_accounts WHERE email=?', addr)) fail(409, 'An account already exists for this email. Sign in instead.');
  const recent = await one(env, 'SELECT id FROM customer_registration_challenges WHERE email=? AND consumed_at IS NULL AND created_at>? LIMIT 1', addr, new Date(Date.now() - 60_000).toISOString());
  if (recent) fail(429, 'A verification code was sent recently. Wait one minute before requesting another.');
  const id = uid(), pin = sixDigitPin(), issued = now();
  const codeHash = await L.hmacSha256(env.OTP_PEPPER, id + ':' + pin);
  await env.DB.batch([
    q(env, 'UPDATE customer_registration_challenges SET consumed_at=? WHERE email=? AND consumed_at IS NULL', issued, addr),
    q(env, 'INSERT INTO customer_registration_challenges (id,email,password_hash,code_hash,expires_at,created_at) VALUES (?,?,?,?,?,?)', id, addr, passwordHash, codeHash, new Date(Date.now() + 15 * 60_000).toISOString(), issued),
  ]);
  try {
    await sendResendEmail(env, {
      to: [addr],
      subject: 'Verify your Fox Digital customer account',
      text: 'Your Fox Digital account verification code is ' + pin + '. It expires in 15 minutes and can only be used once. If you did not request this account, ignore this email.',
      html: '<p>Your Fox Digital account verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">' + pin + '</p><p>It expires in 15 minutes and can only be used once.</p>',
      idempotencyKey: 'customer-register/' + id,
    });
  } catch {
    await run(env, 'DELETE FROM customer_registration_challenges WHERE id=? AND consumed_at IS NULL', id);
    fail(503, 'The verification email could not be sent. Check back later.');
  }
  return { challengeId: id, expiresInSeconds: 900 };
}, { open: true });

route('POST', '/api/customer/auth/verify', async (ctx) => {
  const { env, body } = ctx;
  requireOtpPepper(env);
  const challengeId = text(body.challengeId, 'Challenge', { max: 50, required: true });
  const pin = text(body.pin, 'Code', { max: 6, required: true });
  if (!/^\d{6}$/.test(pin)) fail(401, 'The code is invalid or expired');
  await limitAuth(env, 'customer-verify-ip:' + requestIp(ctx.request), 30, 60);
  const challenge = await one(env, 'SELECT * FROM customer_registration_challenges WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<5', challengeId, now());
  if (!challenge) fail(401, 'The code is invalid or expired');
  const supplied = await L.hmacSha256(env.OTP_PEPPER, challengeId + ':' + pin);
  if (!L.safeEqual(supplied, challenge.code_hash)) {
    await run(env, 'UPDATE customer_registration_challenges SET attempts=attempts+1, consumed_at=CASE WHEN attempts>=4 THEN ? ELSE consumed_at END WHERE id=? AND consumed_at IS NULL', now(), challengeId);
    fail(401, 'The code is invalid or expired');
  }
  const consumed = await run(env, 'UPDATE customer_registration_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<5', now(), challengeId, now());
  if (!consumed.meta.changes) fail(401, 'The code is invalid or expired');
  const id = uid();
  const created = await run(env, 'INSERT OR IGNORE INTO customer_accounts (id,email,password_hash,verified_at,created_at) VALUES (?,?,?,?,?)', id, challenge.email, challenge.password_hash, now(), now());
  if (!created.meta.changes) fail(409, 'An account already exists for this email. Sign in instead.');
  await audit(env, 'customer', 'customer.account_created');
  return newCustomerSession(ctx, id);
}, { open: true });

route('POST', '/api/customer/auth/login', async (ctx) => {
  const { env, body, request } = ctx;
  requireOtpPepper(env);
  const addr = email(body.email);
  await limitAuth(env, 'customer-login-ip:' + requestIp(request), 20, 60);
  await limitAuth(env, 'customer-login-email:' + addr, 10, 900);
  const account = await one(env, 'SELECT * FROM customer_accounts WHERE email=?', addr);
  if (!account) {
    await L.verifyPassword(env, String(body.password || '').slice(0, 200), 'pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000').catch(() => false);
    fail(401, 'Email or password is incorrect, or the account is briefly locked');
  }
  if (account.locked_until && account.locked_until > now()) fail(401, 'Email or password is incorrect, or the account is briefly locked');
  if (!(await L.verifyPassword(env, String(body.password || '').slice(0, 200), account.password_hash))) {
    await run(env, 'UPDATE customer_accounts SET failed_logins=failed_logins+1, locked_until=CASE WHEN failed_logins>=4 THEN ? ELSE locked_until END WHERE id=?', addDays(15 / 1440), account.id);
    fail(401, 'Email or password is incorrect, or the account is briefly locked');
  }
  await run(env, 'UPDATE customer_accounts SET failed_logins=0,locked_until=NULL WHERE id=?', account.id);
  return newCustomerSession(ctx, account.id);
}, { open: true });

route('GET', '/api/customer/auth/session', async ({ customer, customerSessionExpiresAt }) => ({ ok: true, email: customer.email, expiresAt: customerSessionExpiresAt }), { auth: 'customer' });
route('POST', '/api/customer/auth/logout', async (ctx) => {
  await run(ctx.env, 'DELETE FROM customer_account_sessions WHERE token_hash=?', ctx.tokenHash);
  clearCustomerCookie(ctx);
  return { ok: true };
}, { auth: 'customer' });
route('POST', '/api/customer/auth/password', async (ctx) => {
  const { env, body, customer } = ctx;
  if (!(await L.verifyPassword(env, String(body.current || ''), customer.password_hash))) fail(403, 'Current password is incorrect');
  await env.DB.batch([
    q(env, 'UPDATE customer_accounts SET password_hash=? WHERE id=?', await L.hashPassword(env, strongPassword(body.next)), customer.id),
    q(env, 'DELETE FROM customer_account_sessions WHERE account_id=?', customer.id),
  ]);
  clearCustomerCookie(ctx);
  return { ok: true };
}, { auth: 'customer' });

route('GET', '/api/customer/dashboard', async ({ env, customer }) => {
  const orders = await all(env, 'SELECT id,business_name,service_type,stage,created_at,updated_at FROM leads WHERE lower(email)=? ORDER BY created_at DESC LIMIT 100', customer.email);
  const invoices = await all(env, 'SELECT i.id,i.number,i.kind,i.amount,i.status,i.created_at,(SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid,c.business_name,p.title AS project_title FROM invoices i JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id LEFT JOIN customers c ON c.id=i.customer_id WHERE lower(l.email)=? ORDER BY i.created_at DESC LIMIT 100', customer.email);
  const subscriptions = await all(env, 'SELECT s.stripe_subscription_id,s.status,s.monthly_amount,s.updated_at,c.business_name,p.title AS project_title FROM stripe_subscriptions s JOIN customers c ON c.id=s.customer_id LEFT JOIN projects p ON p.id=s.project_id WHERE lower(c.email)=? ORDER BY s.updated_at DESC LIMIT 100', customer.email);
  return { account: { email: customer.email }, orders, invoices, subscriptions };
}, { auth: 'customer' });

route('POST', '/api/customer/orders', async (ctx) => {
  const { env, body, request, customer } = ctx;
  if (body.website_url) return { ok: true };
  if (body.privacyAccepted !== true) fail(400, 'Please confirm you have read the privacy notice');
  const recent = await one(env, "SELECT COUNT(*) AS total FROM leads WHERE lower(email)=? AND source='customer_portal' AND created_at>?", customer.email, addDays(-1 / 24));
  if (recent.total >= 5) fail(429, 'Too many new order requests. Please wait before trying again.');
  const ipHash = await L.sha256((env.AUTH_PEPPER || 'fox') + ':' + requestIp(request));
  const token = L.randomToken(24);
  const lead = { ...readLead(body), email: customer.email, id: uid(), source: 'customer_portal', tokenHash: await L.sha256(token), ipHash };
  const stopped = await L.isStopped(env), quote = stopped ? null : autoQuote(lead), convo = uid();
  const statements = [leadStmt(env, lead),
    q(env, "INSERT INTO lead_interactions (id,lead_id,kind,detail,created_at) VALUES (?,?,'intake','Order requested from the customer account',?)", uid(), lead.id, now()),
    q(env, 'INSERT INTO conversations (id,lead_id,subject,created_at) VALUES (?,?,?,?)', convo, lead.id, 'Customer order: ' + lead.business_name, now()),
    q(env, "INSERT INTO messages (id,conversation_id,direction,body,status,created_at) VALUES (?,?,'in',?,'received',?)", uid(), convo, lead.intake.goals || '(no goals given)', now())];
  if (!stopped) {
    if (quote) statements.push(quoteStmt(env, lead.id, quote));
    statements.push(q(env, "UPDATE leads SET score=?,proposal=?,stage='qualified' WHERE id=?", scoreLead(lead), proposalText(lead, quote), lead.id));
  }
  statements.push(auditStmt(env, 'customer', 'customer.order_requested', lead.id));
  await env.DB.batch(statements);
  return { ok: true, orderId: lead.id, statusUrl: new URL('/status.html#' + token, request.url).toString() };
}, { auth: 'customer' });

route('GET', '/api/customer/invoices/:id/html', async ({ env, params, customer }) => {
  const invoice = await one(env, 'SELECT i.id FROM invoices i JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id WHERE i.id=? AND lower(l.email)=?', params.id, customer.email);
  if (!invoice) fail(404, 'Invoice not found');
  return { html: await invoiceHtml(env, invoice.id) };
}, { auth: 'customer' });
route('POST', '/api/customer/invoices/:id/checkout', async (ctx) => {
  const invoice = await one(ctx.env, "SELECT i.id FROM invoices i JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id WHERE i.id=? AND lower(l.email)=? AND i.status='issued'", ctx.params.id, ctx.customer.email);
  if (!invoice) fail(404, 'Invoice not found or not payable');
  return createInvoiceCheckout(ctx.env, invoice.id, ctx.request.url);
}, { auth: 'customer' });
route('POST', '/api/customer/subscriptions/:id/portal', async (ctx) => {
  const row = await one(ctx.env, 'SELECT sc.stripe_customer_id FROM stripe_subscriptions s JOIN customers c ON c.id=s.customer_id JOIN stripe_customers sc ON sc.customer_id=c.id WHERE s.stripe_subscription_id=? AND lower(c.email)=? AND s.status IN (?,?,?)', ctx.params.id, ctx.customer.email, 'active', 'trialing', 'past_due');
  if (!row) fail(404, 'Subscription not found');
  return createCustomerPortalForStripeId(ctx.env, row.stripe_customer_id, ctx.request.url);
}, { auth: 'customer' });

// ---------------- dashboard reads ----------------
route('GET', '/api/overview', async ({ env }) => ({
  finance: await financeSnapshot(env),
  agents: await all(env, 'SELECT * FROM agents ORDER BY name'),
  customerAccounts: Number((await one(env, 'SELECT COUNT(*) AS count FROM customer_accounts'))?.count || 0),
  stopped: await L.isStopped(env),
}));
route('GET', '/api/notifications', async ({ env }) => {
  const rows = await all(env, 'SELECT id,invoice_number,amount_pence,currency,email_status,email_sent_at,read_at,created_at FROM owner_notifications ORDER BY created_at DESC LIMIT 100');
  const count = await one(env, 'SELECT COUNT(*) AS unread FROM owner_notifications WHERE read_at IS NULL');
  return { rows, unread: Number(count?.unread || 0) };
});
route('POST', '/api/notifications/:id/read', async ({ env, params }) => {
  const notice = await one(env, 'SELECT id FROM owner_notifications WHERE id=?', params.id);
  if (!notice) fail(404, 'Payment notice not found');
  await run(env, 'UPDATE owner_notifications SET read_at=COALESCE(read_at,?) WHERE id=?', now(), params.id);
  return { ok: true };
});
route('POST', '/api/notifications/:id/email', async ({ env, params }) => {
  const notice = await one(env, 'SELECT payment_intent_id FROM owner_notifications WHERE id=?', params.id);
  if (!notice) fail(404, 'Payment notice not found');
  return sendOwnerPaymentNotice(env, notice.payment_intent_id);
});
const LISTS = {
  leads: 'SELECT id, business_name, contact_name, email, service_type, source, score, stage, created_at FROM leads ORDER BY created_at DESC',
  customers: 'SELECT * FROM customers ORDER BY created_at DESC',
  quotes: 'SELECT qt.*, l.business_name FROM quotes qt JOIN leads l ON l.id=qt.lead_id ORDER BY qt.created_at DESC',
  projects: 'SELECT * FROM projects ORDER BY updated_at DESC',
  invoices: 'SELECT i.*, c.business_name, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid FROM invoices i LEFT JOIN customers c ON c.id=i.customer_id ORDER BY i.created_at DESC',
  stripe_subscriptions: 'SELECT s.*, c.business_name, p.title AS project_title FROM stripe_subscriptions s JOIN customers c ON c.id=s.customer_id LEFT JOIN projects p ON p.id=s.project_id ORDER BY s.updated_at DESC',
  payments: 'SELECT p.*, i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id ORDER BY p.created_at DESC',
  expenses: 'SELECT * FROM expenses ORDER BY created_at DESC',
  marketing: 'SELECT * FROM marketing_content ORDER BY created_at DESC',
  approvals: "SELECT * FROM approvals ORDER BY (status='pending') DESC, created_at DESC",
  messages: 'SELECT m.*, l.business_name, l.email FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN leads l ON l.id=c.lead_id ORDER BY m.created_at DESC',
  tasks: 'SELECT * FROM agent_tasks ORDER BY created_at DESC',
  logs: 'SELECT * FROM audit_logs ORDER BY created_at DESC',
  deployments: 'SELECT * FROM website_deployments ORDER BY created_at DESC',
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
route('GET', '/api/projects/:id', async ({ env, params }) => {
  const project = await getProject(env, params.id);
  return {
    project,
    files: await all(env, 'SELECT path, content, updated_at FROM deliverables WHERE project_id=? ORDER BY path', params.id),
    discordLive: Boolean(env.DISCORD_BOT_TOKEN && env.DISCORD_APPLICATION_ID && env.DISCORD_PUBLIC_KEY),
    discordOrderKey: project.type === 'discord' ? await paidDiscordOrderKeyStatus(env, params.id) : null,
  };
});
const notStopped = async (env) => { if (await L.isStopped(env)) fail(423, 'Emergency stop is on'); };
route('POST', '/api/projects/:id/build', async ({ env, params }) => { await notStopped(env); const n = await buildProject(env, params.id); await audit(env, 'owner', 'project.built', params.id); return { files: n }; });
route('POST', '/api/projects/:id/qa', async ({ env, params }) => { await notStopped(env); const report = await qaProject(env, params.id); await audit(env, 'owner', 'project.qa', `${params.id} passed=${report.passed}`); return report; });
route('POST', '/api/projects/:id/file', async ({ env, params, body }) => {
  const p = await getProject(env, params.id);
  if (p.status === 'delivered') fail(409, 'Delivered projects are locked');
  if (typeof body.content !== 'string' || body.content.length > 200_000) fail(400, 'File content is missing or too large');
  const r = await run(env, 'UPDATE deliverables SET content=?, updated_at=? WHERE project_id=? AND path=?', body.content, now(), p.id, text(body.path, 'Path', { max: 100 }));
  if (!r.meta.changes) fail(404, 'File not found');
  // Any edit invalidates QA and a waiting handover request.
  await env.DB.batch([
    q(env, "UPDATE projects SET status='built', qa_report=NULL, updated_at=? WHERE id=?", now(), p.id),
    q(env, "UPDATE approvals SET status='superseded', decided_at=? WHERE type='deploy_handover' AND ref_id=? AND status='pending'", now(), p.id),
    auditStmt(env, 'owner', 'project.file_edited', `${p.id} ${body.path}`),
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
route('POST', '/api/projects/:id/discord-key', async ({ env, params, body }) => {
  if (body.confirm !== true) fail(400, 'Confirm this paid Discord order before issuing a key');
  const result = await issueDiscordOrderKeyForOwner(env, params.id);
  await audit(env, 'owner', 'discord.order_key_email_result', params.id + ' ' + result.emailStatus);
  return result;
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
route('POST', '/api/invoices/:id/stripe-checkout', async ({ env, params, request }) => createInvoiceCheckout(env, params.id, request.url));
// Owner records money that has really arrived. Nothing here moves money.
route('POST', '/api/invoices/:id/payment', async ({ env, params, body }) => {
  const i = await one(env, "SELECT i.*, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid FROM invoices i WHERE id=?", params.id) || fail(404, 'Invoice not found');
  if (i.status !== 'issued') fail(409, 'Payments can only be recorded on issued invoices');
  const amount = pence(body.amount);
  if (amount > i.amount - i.paid) fail(400, 'Payment is more than the amount due');
  const method = pick(body.method, ['bank', 'paypal'], 'bank');
  const stmts = [q(env, 'INSERT INTO payments (id, invoice_id, amount, method, reference, created_at) VALUES (?,?,?,?,?,?)', uid(), i.id, amount, method, text(body.reference, 'Reference', { max: 100 }), now()),
    auditStmt(env, 'owner', 'payment.recorded', `${i.number} ${amount}`)];
  if (amount === i.amount - i.paid) stmts.push(q(env, "UPDATE invoices SET status='paid' WHERE id=?", i.id));
  await env.DB.batch(stmts);
  return { ok: true };
});
route('POST', '/api/invoices/:id/refund', async ({ env, params, body }) => {
  const i = await one(env, 'SELECT * FROM invoices WHERE id=?', params.id) || fail(404, 'Invoice not found');
  await approvalStmt(env, 'refund', i.id, `Record refund on ${i.number}`, { amount: pence(body.amount), reference: text(body.reference, 'Reference', { max: 100 }) }).run();
  return { ok: true };
});
route('POST', '/api/expenses', async ({ env, body }) => {
  const id = uid(), description = text(body.description, 'Description', { max: 200, required: true }), amount = pence(body.amount);
  await env.DB.batch([q(env, 'INSERT INTO expenses (id, description, amount, created_at) VALUES (?,?,?,?)', id, description, amount, now()),
    approvalStmt(env, 'spend', id, `Spend £${(amount / 100).toFixed(2)}: ${description}`)]);
  return { id };
});

// ---------------- marketing, approvals, agents, settings ----------------
route('POST', '/api/marketing/:id/posted', async ({ env, params }) => {
  const r = await run(env, "UPDATE marketing_content SET status='posted', posted_at=? WHERE id=? AND status='approved'", now(), params.id);
  if (!r.meta.changes) fail(409, 'Approve the content before marking it posted');
  await audit(env, 'owner', 'marketing.posted', params.id);
  return { ok: true };
});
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
route('POST', '/api/emergency-stop', async ({ env, body }) => {
  const on = body.on === true;
  await env.DB.batch([q(env, "UPDATE settings SET value=? WHERE key='emergency_stop'", on ? '1' : '0'), auditStmt(env, 'owner', on ? 'emergency_stop.on' : 'emergency_stop.off')]);
  return { stopped: on };
});
route('GET', '/api/settings', async ({ env }) => ({ settings: await L.getSettings(env), services: SERVICES, discordBot: Boolean(env.DISCORD_BOT_TOKEN && env.DISCORD_APPLICATION_ID && env.DISCORD_PUBLIC_KEY), stripe: stripeStatus(env), email: { ownerNotices: resendReady(env) && !!env.OWNER_EMAIL }, ai: { connected: !!env.AI, usedToday: await callsToday(env), dailyLimit: dailyLimit(env) } }));
route('POST', '/api/ai/test', async ({ env }) => {
  await notStopped(env);
  if (!env.AI) fail(409, 'AI is not connected here. It works after deploying to Cloudflare.');
  const out = await ask(env, 'Set "text" to the single word: ready', {}, { text: { type: 'string' } });
  if (!out) fail(502, 'AI did not answer: it may be switched off, over the daily limit, or unavailable. See Activity logs.');
  return { ok: true };
});
const SETTINGS = ['ai_enabled', 'hot_score', 'business_name', 'legal_name', 'business_address', 'contact_email', 'bank_account_name', 'bank_sort_code', 'bank_account_number', 'stripe_link', 'paypal_note', 'site_url'];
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

// ---------------- entry ----------------
function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const h = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Origin' };
  if (origin && allowed.includes(origin)) Object.assign(h, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400' });
  return h;
}

export default {
  async fetch(request, env, executionContext) {
    const headers = corsHeaders(request, env);
    const responseHeaders = {};
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers, ...responseHeaders, 'Content-Type': 'application/json' } });
    try {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname === '/api/stripe/webhook') return json(await handleStripeWebhook(request, env, executionContext));
      if (request.method === 'POST' && url.pathname === '/api/discord/interactions') return json(await handleDiscordInteraction(request, env, executionContext));
      let match;
      const r = routes.find((x) => x.method === request.method && (match = url.pathname.match(x.re)));
      if (!r) return json({ error: 'Not found' }, 404);
      const ctx = { env, request, url, params: match.groups || {}, body: {}, responseHeaders };
      if (request.method === 'POST' && (!r.open || url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/customer/auth/'))) assertSameOrigin(request, url);
      if (!r.open) {
        const customerAuth = r.auth === 'customer';
        const token = readCookie(request, customerAuth ? CUSTOMER_COOKIE : OWNER_COOKIE).match(/^[a-f0-9]{64}$/)?.[0];
        if (!token) { customerAuth ? clearCustomerCookie(ctx) : clearOwnerCookie(ctx); fail(401, 'Please sign in'); }
        ctx.tokenHash = await L.sha256(token);
        if (customerAuth) {
          const session = await one(env, 'SELECT a.*,s.expires_at AS session_expires_at FROM customer_account_sessions s JOIN customer_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?', ctx.tokenHash, now());
          if (!session) { clearCustomerCookie(ctx); fail(401, 'Please sign in'); }
          ctx.customer = session;
          ctx.customerSessionExpiresAt = session.session_expires_at;
        } else {
          const session = await one(env, 'SELECT u.*,s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.role=?', ctx.tokenHash, now(), 'owner');
          if (!session) { clearOwnerCookie(ctx); fail(401, 'Please sign in'); }
          ctx.user = session;
          ctx.sessionExpiresAt = session.session_expires_at;
        }
      }
      if (request.method === 'POST') {
        // Requiring JSON blocks cross-site form posts.
        if (!request.headers.get('content-type')?.startsWith('application/json')) fail(415, 'Send JSON');
        const raw = await request.text();
        if (raw.length > 250_000) fail(413, 'Request is too large');
        try { ctx.body = JSON.parse(raw || '{}'); } catch { fail(400, 'Invalid JSON'); }
        if (!ctx.body || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) fail(400, 'Invalid request');
      }
      return json(await r.handler(ctx));
    } catch (e) {
      if (e instanceof L.HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong' }, 500); // never leak internals
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => { for (const step of CRON_GROUPS[new Date(event.scheduledTime).getUTCMinutes()] || []) await runStep(env, step); })());
  },
};
