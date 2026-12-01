import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';

test('checkout webhook requires exact order reference, amount and currency', async () => {
  const env = { DB: createD1().migrate(), STRIPE_WEBHOOK_SECRET: 'whsec_integrity_test' };
  const orderId = 'order_integrity_test';
  const sessionId = 'cs_integrity_test_001';
  await env.DB.prepare('INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(orderId, 'buyer@example.com', 'Buyer', 'Example Ltd', '[]', 12500, 25000, 'gbp', 'pending_payment', new Date().toISOString()).run();

  async function send(eventId, overrides = {}) {
    const timestamp = Math.floor(Date.now() / 1000);
    const event = { id: eventId, object: 'event', type: 'checkout.session.completed', livemode: false,
      data: { object: { id: sessionId, object: 'checkout.session', client_reference_id: orderId,
        amount_total: 12500, currency: 'gbp', payment_status: 'paid',
        metadata: { order_id: orderId }, ...overrides } } };
    const raw = JSON.stringify(event);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${raw}`)))]
      .map((b) => b.toString(16).padStart(2, '0')).join('');
    return worker.fetch(new Request('https://api.example/api/stripe/webhook', {
      method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${sig}`, 'content-type': 'application/json' }, body: raw,
    }), env);
  }

  assert.equal((await send('evt_integrity_bad_amount', { amount_total: 1 })).status, 200);
  assert.equal((await env.DB.prepare('SELECT status,stripe_session_id FROM checkout_orders WHERE id=?').bind(orderId).first()).status, 'pending_payment');
  assert.equal((await send('evt_integrity_bad_currency', { currency: 'usd' })).status, 200);
  assert.equal((await env.DB.prepare('SELECT status,stripe_session_id FROM checkout_orders WHERE id=?').bind(orderId).first()).status, 'pending_payment');
  assert.equal((await send('evt_integrity_bad_reference', { client_reference_id: 'another_order' })).status, 200);
  assert.equal((await env.DB.prepare('SELECT status,stripe_session_id FROM checkout_orders WHERE id=?').bind(orderId).first()).status, 'pending_payment');

  assert.equal((await send('evt_integrity_valid')).status, 200);
  const paid = await env.DB.prepare('SELECT status,stripe_session_id FROM checkout_orders WHERE id=?').bind(orderId).first();
  assert.equal(paid.status, 'paid');
  assert.equal(paid.stripe_session_id, sessionId);
});
