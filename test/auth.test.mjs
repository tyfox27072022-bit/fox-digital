import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';

const PASSWORD = 'correct horse battery';
const makeEnv = ({ mail = true } = {}) => {
  const env = {
    DB: createD1().migrate(),
    SETUP_TOKEN: 'test-setup-token-123',
    AUTH_PEPPER: 'test-password-pepper',
    OTP_PEPPER: 'test-owner-otp-pepper-32-bytes-minimum',
    OWNER_EMAIL: 'owner@example.com',
    RESEND_API_KEY: mail ? 're_test_only' : '',
    RESEND_FROM: 'Fox Digital <auth@example.test>',
    sentEmails: [],
  };
  env.RESEND_FETCH = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init.headers.Authorization, 'Bearer re_test_only');
    env.sentEmails.push({ payload: JSON.parse(init.body), idempotencyKey: init.headers['Idempotency-Key'] });
    return new Response('{"id":"email_test"}', { status: 200 });
  };
  return env;
};

async function call(env, method, path, body, { cookie, origin = 'https://fox.example', headers = {} } = {}) {
  const requestHeaders = {
    ...(body !== undefined && { 'content-type': 'application/json' }),
    ...(method === 'POST' && { origin }),
    ...(cookie && { cookie }),
    ...headers,
  };
  const response = await worker.fetch(new Request('https://fox.example' + path, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  return { response, data: await response.json() };
}

function codeFrom(env, index = -1) {
  return env.sentEmails.at(index)?.payload.text.match(/\b\d{6}\b/)?.[0];
}
async function beginSetup(env) {
  const started = await call(env, 'POST', '/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: env.OWNER_EMAIL, password: PASSWORD,
  });
  assert.equal(started.response.status, 200, started.data.error);
  assert.ok(started.data.challengeId);
  assert.equal('token' in started.data, false);
  assert.equal(started.response.headers.get('set-cookie'), null);
  return started.data.challengeId;
}
async function verify(env, challengeId, pin = codeFrom(env)) {
  return call(env, 'POST', '/api/auth/verify', { challengeId, pin });
}

test('owner setup requires email OTP and issues a short-lived HttpOnly cookie', async () => {
  const env = makeEnv();
  const challengeId = await beginSetup(env);
  const sent = env.sentEmails[0];
  assert.deepEqual(sent.payload.to, [env.OWNER_EMAIL]);
  assert.match(sent.idempotencyKey, /^owner-sign-in\//);
  const row = await env.DB.prepare('SELECT code_hash, attempts FROM auth_challenges WHERE id=?').bind(challengeId).first();
  assert.notEqual(row.code_hash, codeFrom(env));
  assert.equal(row.attempts, 0);

  const result = await verify(env, challengeId);
  assert.equal(result.response.status, 200, result.data.error);
  const cookie = result.response.headers.get('set-cookie');
  assert.match(cookie, /^__Host-fd_owner=[a-f0-9]{64}; Path=\//);
  assert.match(cookie, /Max-Age=3600/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal('token' in result.data, false);

  assert.equal((await call(env, 'GET', '/api/auth/session', undefined, { cookie: cookie.split(';')[0] })).response.status, 200);
  assert.equal((await call(env, 'GET', '/api/auth/session', undefined, { headers: { Authorization: 'Bearer ' + cookie.split('=')[1].split(';')[0] } })).response.status, 401);
  assert.equal((await verify(env, challengeId)).response.status, 401, 'a code can only be consumed once');
});

test('owner login needs password and a fresh PIN for each session', async () => {
  const env = makeEnv();
  const firstChallenge = await beginSetup(env);
  const first = await verify(env, firstChallenge);
  assert.equal(first.response.status, 200);
  const login = await call(env, 'POST', '/api/auth/login', { email: env.OWNER_EMAIL, password: PASSWORD });
  assert.equal(login.response.status, 200, login.data.error);
  assert.notEqual(login.data.challengeId, firstChallenge);
  assert.equal(login.response.headers.get('set-cookie'), null);
  const second = await verify(env, login.data.challengeId);
  assert.equal(second.response.status, 200);
  assert.notEqual(second.response.headers.get('set-cookie'), first.response.headers.get('set-cookie'));
});

test('owner PIN expires, wrong attempts are capped, and cross-origin writes are rejected', async () => {
  const env = makeEnv();
  const challengeId = await beginSetup(env);
  await env.DB.prepare('UPDATE auth_challenges SET expires_at=?,created_at=? WHERE id=?')
    .bind(new Date(Date.now() - 1000).toISOString(), new Date(Date.now() - 61_000).toISOString(), challengeId).run();
  assert.equal((await verify(env, challengeId)).response.status, 401);

  const login = await call(env, 'POST', '/api/auth/login', { email: env.OWNER_EMAIL, password: PASSWORD });
  assert.equal(login.response.status, 200);
  const pin = codeFrom(env);
  for (let i = 0; i < 5; i++) {
    assert.equal((await verify(env, login.data.challengeId, '000000')).response.status, 401);
  }
  assert.equal((await verify(env, login.data.challengeId, pin)).response.status, 401, 'five incorrect attempts consume the challenge');

  const nextLogin = await call(env, 'POST', '/api/auth/login', { email: env.OWNER_EMAIL, password: PASSWORD });
  assert.equal(nextLogin.response.status, 200);
  const signed = await verify(env, nextLogin.data.challengeId);
  const cookie = signed.response.headers.get('set-cookie').split(';')[0];
  const csrf = await call(env, 'POST', '/api/emergency-stop', { on: true }, { cookie, origin: 'https://attacker.example' });
  assert.equal(csrf.response.status, 403);
});

test('owner logout expires the cookie and deletes its server session', async () => {
  const env = makeEnv();
  const challengeId = await beginSetup(env);
  const signed = await verify(env, challengeId);
  const cookie = signed.response.headers.get('set-cookie').split(';')[0];
  const loggedOut = await call(env, 'POST', '/api/auth/logout', {}, { cookie });
  assert.equal(loggedOut.response.status, 200);
  assert.match(loggedOut.response.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call(env, 'GET', '/api/auth/session', undefined, { cookie })).response.status, 401);
});

test('owner setup fails closed without Resend and does not create an account', async () => {
  const env = makeEnv({ mail: false });
  const result = await call(env, 'POST', '/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: env.OWNER_EMAIL, password: PASSWORD,
  });
  assert.equal(result.response.status, 503);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS count FROM users').first().then((r) => r.count), 0);
});

test('owner payment notices are private, acknowledgeable, and email retries are idempotent', async () => {
  const env = makeEnv();
  const challengeId = await beginSetup(env);
  const signed = await verify(env, challengeId);
  const cookie = signed.response.headers.get('set-cookie').split(';')[0];
  const at = new Date().toISOString();
  await env.DB.prepare('INSERT INTO leads (id,business_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind('lead_notice','Test Shop','buyer@example.com','website','intake','{}',at,at).run();
  await env.DB.prepare('INSERT INTO customers (id,lead_id,business_name,email,created_at) VALUES (?,?,?,?,?)')
    .bind('customer_notice','lead_notice','Test Shop','buyer@example.com',at).run();
  await env.DB.prepare('INSERT INTO projects (id,lead_id,customer_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .bind('project_notice','lead_notice','customer_notice','website','Test project',at,at).run();
  await env.DB.prepare('INSERT INTO invoices (id,number,project_id,kind,amount,status,created_at) VALUES (?,?,?,?,?,?,?)')
    .bind('invoice_notice','FD-TEST-1','project_notice','deposit',5000,'paid',at).run();
  await env.DB.prepare('INSERT INTO owner_notifications (id,payment_intent_id,invoice_id,invoice_number,amount_pence,currency,email_status,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind('notice_1','pi_notice','invoice_notice','FD-TEST-1',5000,'gbp','failed',at).run();

  assert.equal((await call(env, 'GET', '/api/notifications')).response.status, 401);
  const inbox = await call(env, 'GET', '/api/notifications', undefined, { cookie });
  assert.equal(inbox.response.status, 200);
  assert.equal(inbox.data.unread, 1);
  assert.equal(inbox.data.rows[0].invoice_number, 'FD-TEST-1');
  const sent = await call(env, 'POST', '/api/notifications/notice_1/email', {}, { cookie });
  assert.equal(sent.response.status, 200);
  assert.equal(sent.data.emailStatus, 'sent');
  assert.equal(env.sentEmails.at(-1).payload.to[0], env.OWNER_EMAIL);
  await call(env, 'POST', '/api/notifications/notice_1/read', {}, { cookie });
  assert.equal((await call(env, 'GET', '/api/notifications', undefined, { cookie })).data.unread, 0);
});

test('customer account registration verifies email, returns a private session cookie, and accepts an order request', async () => {
  const env = makeEnv();
  const started = await call(env, 'POST', '/api/customer/auth/register', { email: 'buyer@example.com', password: PASSWORD });
  assert.equal(started.response.status, 200, started.data.error);
  assert.equal(started.response.headers.get('set-cookie'), null);
  assert.deepEqual(env.sentEmails[0].payload.to, ['buyer@example.com']);
  assert.match(env.sentEmails[0].idempotencyKey, /^customer-register\//);
  const verified = await call(env, 'POST', '/api/customer/auth/verify', { challengeId: started.data.challengeId, pin: codeFrom(env) });
  assert.equal(verified.response.status, 200, verified.data.error);
  assert.equal('token' in verified.data, false);
  const cookie = verified.response.headers.get('set-cookie');
  assert.match(cookie, /^__Host-fd_customer=[a-f0-9]{64}; Path=\//);
  assert.match(cookie, /Max-Age=2592000/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal((await call(env, 'POST', '/api/customer/auth/verify', { challengeId: started.data.challengeId, pin: codeFrom(env) })).response.status, 401, 'verification code cannot be replayed');
  assert.equal((await call(env, 'GET', '/api/customer/dashboard')).response.status, 401);
  const dashboard = await call(env, 'GET', '/api/customer/dashboard', undefined, { cookie: cookie.split(';')[0] });
  assert.equal(dashboard.response.status, 200, dashboard.data.error);
  assert.equal(dashboard.data.account.email, 'buyer@example.com');
  const rejected = await call(env, 'POST', '/api/customer/orders', { businessName: 'Shop', goals: 'Website', privacyAccepted: true }, { cookie: cookie.split(';')[0], origin: 'https://attacker.example' });
  assert.equal(rejected.response.status, 403);
  const order = await call(env, 'POST', '/api/customer/orders', { businessName: 'Buyer Shop', serviceType: 'website', goals: 'Build a small site', privacyAccepted: true }, { cookie: cookie.split(';')[0] });
  assert.equal(order.response.status, 200, order.data.error);
  assert.match(order.data.statusUrl, /^https:\/\/fox\.example\/status\.html#/);
  const stored = await env.DB.prepare('SELECT email,source FROM leads WHERE id=?').bind(order.data.orderId).first();
  assert.equal(stored.email, 'buyer@example.com');
  assert.equal(stored.source, 'customer_portal');
  const changed = await call(env, 'POST', '/api/customer/auth/password', { current: PASSWORD, next: 'a much better new password' }, { cookie: cookie.split(';')[0] });
  assert.equal(changed.response.status, 200, changed.data.error);
  assert.match(changed.response.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call(env, 'GET', '/api/customer/dashboard', undefined, { cookie: cookie.split(';')[0] })).response.status, 401);
  assert.equal((await call(env, 'POST', '/api/customer/auth/login', { email: 'buyer@example.com', password: PASSWORD })).response.status, 401);
  const loggedIn = await call(env, 'POST', '/api/customer/auth/login', { email: 'buyer@example.com', password: 'a much better new password' });
  assert.equal(loggedIn.response.status, 200, loggedIn.data.error);
  const logout = await call(env, 'POST', '/api/customer/auth/logout', {}, { cookie: loggedIn.response.headers.get('set-cookie').split(';')[0] });
  assert.equal(logout.response.status, 200);
  assert.match(logout.response.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call(env, 'GET', '/api/customer/dashboard', undefined, { cookie: loggedIn.response.headers.get('set-cookie').split(';')[0] })).response.status, 401);
});

test('customer accounts expose only invoices and subscriptions for the verified email', async () => {
  const env = makeEnv();
  const started = await call(env, 'POST', '/api/customer/auth/register', { email: 'buyer@example.com', password: PASSWORD });
  const verified = await call(env, 'POST', '/api/customer/auth/verify', { challengeId: started.data.challengeId, pin: codeFrom(env) });
  const cookie = verified.response.headers.get('set-cookie').split(';')[0];
  const at = new Date().toISOString();
  for (const [tag, address] of [['mine', 'buyer@example.com'], ['other', 'other@example.com']]) {
    await env.DB.prepare('INSERT INTO leads (id,business_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind('lead_' + tag, tag + ' Shop', address, 'website', 'intake', '{}', at, at).run();
    await env.DB.prepare('INSERT INTO customers (id,lead_id,business_name,email,created_at) VALUES (?,?,?,?,?)')
      .bind('customer_' + tag, 'lead_' + tag, tag + ' Shop', address, at).run();
    await env.DB.prepare('INSERT INTO projects (id,lead_id,customer_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .bind('project_' + tag, 'lead_' + tag, 'customer_' + tag, 'website', tag + ' project', at, at).run();
    await env.DB.prepare('INSERT INTO invoices (id,number,project_id,kind,amount,status,created_at) VALUES (?,?,?,?,?,?,?)')
      .bind('invoice_' + tag, 'FD-' + tag, 'project_' + tag, 'deposit', 5000, 'issued', at).run();
    await env.DB.prepare('INSERT INTO stripe_customers (customer_id,stripe_customer_id,created_at,updated_at) VALUES (?,?,?,?)')
      .bind('customer_' + tag, 'cus_' + tag, at, at).run();
    await env.DB.prepare('INSERT INTO stripe_subscriptions (stripe_subscription_id,customer_id,project_id,stripe_customer_id,status,monthly_amount,event_created,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind('sub_' + tag, 'customer_' + tag, 'project_' + tag, 'cus_' + tag, 'active', 1200, 1, at, at).run();
  }
  const dashboard = await call(env, 'GET', '/api/customer/dashboard', undefined, { cookie });
  assert.equal(dashboard.response.status, 200, dashboard.data.error);
  assert.deepEqual(dashboard.data.invoices.map((i) => i.id), ['invoice_mine']);
  assert.deepEqual(dashboard.data.subscriptions.map((s) => s.stripe_subscription_id), ['sub_mine']);
  assert.equal((await call(env, 'GET', '/api/customer/invoices/invoice_other/html', undefined, { cookie })).response.status, 404);
  assert.equal((await call(env, 'POST', '/api/customer/subscriptions/sub_other/portal', {}, { cookie })).response.status, 404);
});

test('customer registration codes expire and five wrong attempts consume the challenge', async () => {
  const env = makeEnv();
  const started = await call(env, 'POST', '/api/customer/auth/register', { email: 'buyer@example.com', password: PASSWORD });
  const validPin = codeFrom(env);
  const wrongPin = String((Number(validPin) + 1) % 1_000_000).padStart(6, '0');
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await call(env, 'POST', '/api/customer/auth/verify', { challengeId: started.data.challengeId, pin: wrongPin })).response.status, 401);
  }
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS count FROM customer_accounts').first()).count, 0);
  const expired = await call(env, 'POST', '/api/customer/auth/register', { email: 'expired@example.com', password: PASSWORD });
  await env.DB.prepare('UPDATE customer_registration_challenges SET expires_at=? WHERE id=?')
    .bind(new Date(Date.now() - 1000).toISOString(), expired.data.challengeId).run();
  assert.equal((await call(env, 'POST', '/api/customer/auth/verify', { challengeId: expired.data.challengeId, pin: codeFrom(env) })).response.status, 401);
});
