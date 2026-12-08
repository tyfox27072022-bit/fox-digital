import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { retryCheckoutFulfilment } from '../apps/api/src/stripe.js';

test('verified checkout webhook attaches a session when it arrives before session persistence', async () => {
  const env = { DB: createD1().migrate(), STRIPE_WEBHOOK_SECRET: 'whsec_race_test' };
  const orderId = 'order_webhook_race';
  const sessionId = 'cs_webhook_race_001';
  await env.DB.prepare('INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(orderId, 'buyer@example.com', 'Buyer', 'Example Ltd', '[]', 7500, 7500, 'gbp', 'pending_payment', new Date().toISOString()).run();

  const timestamp = Math.floor(Date.now() / 1000);
  const event = {
    id: 'evt_webhook_race_001',
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
    data: { object: {
      id: sessionId,
      object: 'checkout.session',
      client_reference_id: orderId,
      amount_total: 7500,
      currency: 'gbp',
      payment_status: 'paid',
      customer: 'cus_webhook_race',
      metadata: { order_id: orderId },
    } },
  };
  const raw = JSON.stringify(event);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${raw}`)))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const response = await worker.fetch(new Request('https://api.example/api/stripe/webhook', {
    method: 'POST',
    headers: { 'stripe-signature': `t=${timestamp},v1=${signature}`, 'content-type': 'application/json' },
    body: raw,
  }), env);

  assert.equal(response.status, 200);
  const order = await env.DB.prepare('SELECT status,stripe_session_id,stripe_customer_id,paid_at FROM checkout_orders WHERE id=?').bind(orderId).first();
  assert.equal(order.status, 'paid');
  assert.equal(order.stripe_session_id, sessionId);
  assert.equal(order.stripe_customer_id, 'cus_webhook_race');
  assert.ok(order.paid_at);
});


test('scheduled recovery reclaims a paid checkout left processing by a stopped Worker', async () => {
  const env = { DB: createD1().migrate() };
  const old = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const orderId = 'order_fulfilment_recovery';
  await env.DB.prepare(`INSERT INTO checkout_orders
    (id,email,contact_name,business_name,items,total,contract_total,currency,status,stripe_session_id,stripe_customer_id,
     created_at,paid_at,lead_id,customer_id,project_id,quote_id,status_token_hash,fulfilment_status,fulfilment_started_at)
    VALUES (?,?,?,?,?,?,?,'gbp','paid',?,?,?,?,?,?,?,?,?,'processing',?)`).bind(
      orderId,'recovery@example.com','Buyer','Recovery Bakery',
      JSON.stringify([{code:'landing',name:'Landing page',amount:2500,requirements:{}}]),
      2500,2500,'cs_recovery_001','cus_recovery_001',old,old,
      'lead_recovery_001','customer_recovery_001','project_recovery_001','quote_recovery_001','a'.repeat(64),old
    ).run();

  assert.equal(await retryCheckoutFulfilment(env),1);
  const order = await env.DB.prepare('SELECT fulfilment_status,fulfilment_started_at FROM checkout_orders WHERE id=?').bind(orderId).first();
  assert.equal(order.fulfilment_status,'completed');
  assert.equal(order.fulfilment_started_at,null);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM projects WHERE id=?').bind('project_recovery_001').first()).n,1);
  assert.equal((await env.DB.prepare('SELECT reference FROM payments WHERE id=?').bind('stripe-payment-'+orderId).first()).reference,'cs_recovery_001');
});
