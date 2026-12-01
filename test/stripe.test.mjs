import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createInvoiceCheckout, stripeApi, stripeStatus, verifyStripeSignature } from '../apps/api/src/stripe.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { sha256 } from '../apps/api/src/lib.js';

const encoder = new TextEncoder();
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function signature(secret, body, timestamp) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `t=${timestamp},v1=${hex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${body}`)))}`;
}
async function seedCustomerProject(env, { token = 'customer-status-token', withCare = true } = {}) {
  const at = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO leads (id,business_name,email,service_type,source,intake,status_token_hash,created_at,updated_at,customer_id)
    VALUES ('lead_1','Test Client','client@example.com','website','intake','{}',?,?,?,'customer_1')`).bind(await sha256(token), at, at).run();
  await env.DB.prepare(`INSERT INTO customers (id,lead_id,business_name,email,created_at) VALUES ('customer_1','lead_1','Test Client','client@example.com',?)`).bind(at).run();
  await env.DB.prepare(`INSERT INTO projects (id,lead_id,customer_id,type,title,status,created_at,updated_at)
    VALUES ('project_1','lead_1','customer_1','website','Test website','delivered',?,?)`).bind(at, at).run();
  const items = withCare ? [{ code: 'care', name: 'Site care (first month)', amount: 1900 }] : [];
  await env.DB.prepare(`INSERT INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at)
    VALUES ('quote_1','lead_1',?,20900,0,'accepted',?,?)`).bind(JSON.stringify(items), at, at).run();
  await env.DB.prepare(`INSERT INTO invoices (id,number,project_id,customer_id,kind,amount,status,created_at)
    VALUES ('invoice_1','FD-0001','project_1','customer_1','deposit',10000,'issued',?)`).bind(at).run();
  return token;
}

async function sendSignedWebhook(env, event) {
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const sig = await signature(env.STRIPE_WEBHOOK_SECRET, body, timestamp);
  return worker.fetch(new Request('https://fox.example/api/stripe/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': sig }, body,
  }), env);
}

test('live Stripe configuration rejects test keys and requires webhook secret', () => {
  assert.equal(stripeStatus({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_test_example', STRIPE_WEBHOOK_SECRET: 'whsec_example' }).ready, false);
  assert.equal(stripeStatus({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_live_example' }).ready, false);
  assert.equal(stripeStatus({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'rk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_example' }).ready, true);
  assert.equal(stripeStatus({ STRIPE_MODE: 'test', STRIPE_SECRET_KEY: 'sk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_example' }).ready, false);
});

test('Stripe webhook verification requires the raw body, a valid signature, and a fresh timestamp', async () => {
  const secret = 'whsec_local_test';
  const body = '{"id":"evt_123","type":"unknown","data":{"object":{}}}';
  const timestamp = Math.floor(Date.now() / 1000);
  const sig = await signature(secret, body, timestamp);
  assert.equal(await verifyStripeSignature(body, sig, secret, timestamp), true);
  assert.equal(await verifyStripeSignature(body + ' ', sig, secret, timestamp), false);
  assert.equal(await verifyStripeSignature(body, sig, secret, timestamp - 301), false);
  assert.equal(await verifyStripeSignature(body, 't=1,v1=bad', secret, timestamp), false);
});

test('Stripe API requests use the live secret in the Authorization header and form encoding', async () => {
  const env = { STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'rk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_local_test' };
  let captured;
  const result = await stripeApi(env, '/v1/checkout/sessions', {
    mode: 'subscription',
    'line_items[0][price_data][currency]': 'gbp',
    'line_items[0][price_data][unit_amount]': '1900',
  }, {
    idempotencyKey: 'fox-test-key',
    fetcher: async (url, init) => {
      captured = { url, init };
      return new Response('{"id":"cs_live_example"}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(result.id, 'cs_live_example');
  assert.equal(captured.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(captured.init.headers.Authorization, 'Bearer rk_live_example');
  assert.equal(captured.init.headers['Idempotency-Key'], 'fox-test-key');
  assert.equal(captured.init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const form = new URLSearchParams(captured.init.body);
  assert.equal(form.get('mode'), 'subscription');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '1900');
});

test('webhook route accepts a valid live signature once and rejects a forged signature', async () => {
  const env = { DB: createD1().migrate(), STRIPE_MODE: 'live', STRIPE_WEBHOOK_SECRET: 'whsec_local_test' };
  const body = JSON.stringify({ id: 'evt_local_once', type: 'ignored.event', created: Math.floor(Date.now() / 1000), data: { object: {} } });
  const timestamp = Math.floor(Date.now() / 1000);
  const validSignature = await signature(env.STRIPE_WEBHOOK_SECRET, body, timestamp);
  const send = (sig) => worker.fetch(new Request('https://fox.example/api/stripe/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': sig }, body,
  }), env);
  assert.equal((await send('t=1,v1=bad')).status, 400);
  const accepted = await send(validSignature);
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { received: true });
  const duplicate = await send(validSignature);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), { received: true, duplicate: true });
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM stripe_events').first().then((r) => r.n), 1);
});

test('invoice Checkout is created for the outstanding amount and an open link is reused', async (t) => {
  const env = { DB: createD1().migrate(), STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'rk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_local_test' };
  await seedCustomerProject(env, { withCare: false });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const session = { id: 'cs_live_invoice', url: 'https://checkout.stripe.com/c/pay/cs_live_invoice', status: 'open', expires_at: Math.floor(Date.now() / 1000) + 3600 };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'GET') return new Response(JSON.stringify(session), { status: 200 });
    const form = new URLSearchParams(init.body);
    assert.equal(form.get('mode'), 'payment');
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), '10000');
    assert.equal(form.get('metadata[fox_invoice_id]'), 'invoice_1');
    return new Response(JSON.stringify(session), { status: 200 });
  };
  const first = await createInvoiceCheckout(env, 'invoice_1', 'https://fox.example/api/invoices/invoice_1/stripe-checkout');
  assert.equal(first.reused, false);
  assert.equal(first.url, session.url);
  const second = await createInvoiceCheckout(env, 'invoice_1', 'https://fox.example/api/invoices/invoice_1/stripe-checkout');
  assert.equal(second.reused, true);
  assert.equal(calls.filter((c) => c.init.method !== 'GET').length, 1);
  const saved = await env.DB.prepare('SELECT stripe_checkout_url,stripe_checkout_amount FROM invoices WHERE id=?').bind('invoice_1').first();
  assert.equal(saved.stripe_checkout_url, session.url);
  assert.equal(saved.stripe_checkout_amount, 10000);
});

test('private checkout creates Stripe Checkout only for an issued invoice owned by the status token', async (t) => {
  const env = { DB: createD1().migrate(), STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'rk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_local_test' };
  const token = await seedCustomerProject(env, { withCare: false });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let created = 0;
  globalThis.fetch = async (_url, init) => {
    created += 1;
    const form = new URLSearchParams(init.body);
    assert.equal(form.get('mode'), 'payment');
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), '10000');
    assert.equal(form.get('metadata[fox_invoice_id]'), 'invoice_1');
    assert.equal(form.get('success_url'), 'https://fox.example/checkout.html?stripe=success&session_id={CHECKOUT_SESSION_ID}#' + token);
    return new Response(JSON.stringify({ id: 'cs_live_public', url: 'https://checkout.stripe.com/c/pay/cs_live_public', expires_at: Math.floor(Date.now() / 1000) + 3600 }), { status: 200 });
  };
  const wrongOwner = await worker.fetch(new Request('https://fox.example/api/public/invoice/checkout', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'another-customers-token', invoiceId: 'invoice_1' }),
  }), env);
  assert.equal(wrongOwner.status, 404);
  assert.equal(created, 0);

  const payable = await worker.fetch(new Request('https://fox.example/api/public/invoice/checkout', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, invoiceId: 'invoice_1' }),
  }), env);
  assert.equal(payable.status, 200);
  assert.equal((await payable.json()).url, 'https://checkout.stripe.com/c/pay/cs_live_public');
  assert.equal(created, 1);

  const repeat = await worker.fetch(new Request('https://fox.example/api/public/invoice/checkout', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, invoiceId: 'missing' }),
  }), env);
  assert.equal(repeat.status, 404);
  assert.equal(created, 1);
});

test('site-care subscription and customer portal use live hosted Stripe sessions', async (t) => {
  const env = { DB: createD1().migrate(), STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'rk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_local_test' };
  const token = await seedCustomerProject(env);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes('billing_portal')) return new Response(JSON.stringify({ url: 'https://billing.stripe.com/p/session_live_portal' }), { status: 200 });
    const form = new URLSearchParams(init.body);
    assert.equal(form.get('mode'), 'subscription');
    assert.equal(form.get('line_items[0][price_data][recurring][interval]'), 'month');
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), '1900');
    assert.equal(form.get('subscription_data[trial_period_days]'), '30');
    assert.equal(form.get('subscription_data[metadata][fox_project_id]'), 'project_1');
    return new Response(JSON.stringify({ id: 'cs_live_care', url: 'https://checkout.stripe.com/c/pay/cs_live_care', expires_at: Math.floor(Date.now() / 1000) + 3600 }), { status: 200 });
  };
  const start = await worker.fetch(new Request('https://fox.example/api/public/site-care-checkout', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
  }), env);
  assert.equal(start.status, 200);
  assert.equal((await start.json()).url, 'https://checkout.stripe.com/c/pay/cs_live_care');
  const trial = await env.DB.prepare('SELECT checkout_session_id FROM stripe_subscription_checkouts WHERE project_id=?').bind('project_1').first();
  assert.equal(trial.checkout_session_id, 'cs_live_care');

  const event = { id: 'evt_sub_1', type: 'customer.subscription.created', created: Math.floor(Date.now() / 1000), data: { object: {
    id: 'sub_live_1', customer: 'cus_live_1', status: 'trialing',
    metadata: { fox_customer_id: 'customer_1', fox_project_id: 'project_1', fox_monthly_amount: '1900' },
    items: { data: [{ price: { unit_amount: 1900 } }] },
  } } };
  const webhook = await sendSignedWebhook(env, event);
  assert.equal(webhook.status, 200);
  const mapping = await env.DB.prepare('SELECT stripe_customer_id FROM stripe_customers WHERE customer_id=?').bind('customer_1').first();
  assert.equal(mapping.stripe_customer_id, 'cus_live_1');
  const status = await worker.fetch(new Request('https://fox.example/api/public/status', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
  }), env);
  const view = await status.json();
  assert.equal(view.portalAvailable, true);
  assert.equal(view.siteCareAvailable, false);
  const portal = await worker.fetch(new Request('https://fox.example/api/public/stripe-portal', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
  }), env);
  assert.equal(portal.status, 200);
  assert.equal((await portal.json()).url, 'https://billing.stripe.com/p/session_live_portal');
  assert.equal(calls.length, 2);
});

test('paid Checkout webhook posts one payment and marks an invoice paid idempotently', async () => {
  const env = { DB: createD1().migrate(), STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'rk_live_example', STRIPE_WEBHOOK_SECRET: 'whsec_local_test' };
  const sentNotices = [];
  env.OWNER_EMAIL = 'owner@example.com';
  env.RESEND_API_KEY = 're_test_only';
  env.RESEND_FROM = 'Fox Digital <payments@example.test>';
  env.RESEND_FETCH = async (_url, init) => { sentNotices.push({ payload: JSON.parse(init.body), key: init.headers['Idempotency-Key'] }); return new Response('{"id":"mail_payment"}', { status: 200 }); };
  await seedCustomerProject(env, { withCare: false });
  const event = { id: 'evt_payment_1', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object: {
    id: 'cs_live_paid', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_live_1', amount_total: 10000,
    metadata: { fox_invoice_id: 'invoice_1' },
  } } };
  assert.equal((await sendSignedWebhook(env, event)).status, 200);
  assert.equal((await sendSignedWebhook(env, event)).status, 200);
  const invoice = await env.DB.prepare('SELECT status FROM invoices WHERE id=?').bind('invoice_1').first();
  const payments = await env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id=?').bind('invoice_1').first();
  assert.equal(invoice.status, 'paid');
  assert.equal(payments.n, 1);
  assert.equal(sentNotices.length, 1);
  assert.deepEqual(sentNotices[0].payload.to, ['owner@example.com']);
  assert.equal(sentNotices[0].payload.subject, 'Fox Digital payment received: invoice FD-0001');
  assert.match(sentNotices[0].key, /^fox-payment-notice\//);
  const notice = await env.DB.prepare('SELECT invoice_number,amount_pence,email_status,read_at FROM owner_notifications WHERE payment_intent_id=?').bind('pi_live_1').first();
  assert.deepEqual({ ...notice }, { invoice_number: 'FD-0001', amount_pence: 10000, email_status: 'sent', read_at: null });
});
