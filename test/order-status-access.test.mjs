import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { getCheckoutOrder } from '../apps/api/src/checkout.js';

const envForTest = () => ({ DB:createD1().migrate(), AUTH_PEPPER:'order-status-test-secret' });

test('customer order status is available by private link only after payment, not by order reference', async () => {
  const env = envForTest();
  const orderId = 'order_private_status_1';
  const sessionId = 'cs_private_status_1';
  const stamp = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO checkout_orders
    (id,email,contact_name,business_name,items,total,contract_total,currency,status,stripe_session_id,created_at,paid_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      orderId,'buyer@example.com','Buyer','Example Bakery',
      JSON.stringify([{code:'landing',name:'Landing Page',amount:7500,monthly:false}]),
      7500,7500,'gbp','pending_payment',sessionId,stamp,null
    ).run();

  const pending = await getCheckoutOrder(env,sessionId);
  const pendingBody = await pending.json();
  assert.equal(pending.status,200);
  assert.equal(pendingBody.order.status,'pending_payment');
  assert.equal(pendingBody.order.statusUrl,null);

  await env.DB.prepare("UPDATE checkout_orders SET status='paid',paid_at=? WHERE id=?").bind(stamp,orderId).run();
  const paid = await getCheckoutOrder(env,sessionId);
  const paidBody = await paid.json();
  assert.equal(paidBody.order.status,'paid');
  assert.match(paidBody.order.statusUrl,/^\/status\.html#[a-f0-9]{64}$/);

  const token = paidBody.order.statusUrl.split('#')[1];
  const tokenHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))].map((b)=>b.toString(16).padStart(2,'0')).join('');
  await env.DB.prepare('INSERT INTO leads (id,business_name,contact_name,email,service_type,source,intake,status_token_hash,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind('lead_private_status_1','Example Bakery','Buyer','buyer@example.com','website','checkout','{}',tokenHash,stamp,stamp).run();
  const response = await worker.fetch(new Request('https://fox.example/api/public/status',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token})
  }),env);
  assert.equal(response.status,200,'the private status link opens the customer's status page');
  assert.equal((await response.json()).business,'Example Bakery');

  const guessedReference = await worker.fetch(new Request('https://fox.example/api/public/status',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:orderId})
  }),env);
  assert.equal(guessedReference.status,404,'an order reference is not an access credential');
});
