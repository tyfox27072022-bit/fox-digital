import { q, one, uid, now, auditStmt } from './lib.js';
import { buildProject, qaProject } from './agents.js';
import { applyHostingStripeEvent } from './hosting.js';

const enc = new TextEncoder();
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmac(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

export async function verifyStripeSignature(rawBody, header, secret, timestampNow = Math.floor(Date.now() / 1000)) {
  if (!secret || typeof header !== 'string' || !rawBody) return false;
  const parts = header.split(',').map((part) => part.trim().split('=', 2));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || !signatures.length) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(timestampNow - seconds) > 300) return false;
  const expected = await hmac(secret, `${timestamp}.${rawBody}`);
  return signatures.some((signature) => /^([a-f0-9]{64})$/i.test(signature) && timingSafeEqual(signature.toLowerCase(), expected));
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const SUPPORTED = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
]);

function summary(event) {
  const o = event?.data?.object || {};
  const metadata = o.metadata && typeof o.metadata === 'object' ? o.metadata : {};
  return {
    objectId: typeof o.id === 'string' ? o.id : null,
    objectType: typeof o.object === 'string' ? o.object : null,
    amount: Number.isSafeInteger(o.amount_total) ? o.amount_total : Number.isSafeInteger(o.amount_paid) ? o.amount_paid : Number.isSafeInteger(o.amount_received) ? o.amount_received : null,
    currency: typeof o.currency === 'string' ? o.currency.toLowerCase() : null,
    paymentStatus: typeof o.payment_status === 'string' ? o.payment_status : typeof o.status === 'string' ? o.status : null,
    customerId: typeof o.customer === 'string' ? o.customer : null,
    customerEmail: typeof o.customer_details?.email === 'string' ? o.customer_details.email.slice(0, 254) : typeof o.customer_email === 'string' ? o.customer_email.slice(0, 254) : null,
    paymentLinkId: typeof o.payment_link === 'string' ? o.payment_link : null,
    metadata: JSON.stringify(Object.fromEntries(Object.entries(metadata).filter(([k, v]) => typeof k === 'string' && typeof v === 'string').slice(0, 20))),
    payloadSummary: JSON.stringify({
      subscription: typeof o.subscription === 'string' ? o.subscription : null,
      invoice: typeof o.invoice === 'string' ? o.invoice : null,
      amountRefunded: Number.isSafeInteger(o.amount_refunded) ? o.amount_refunded : null,
      disputeStatus: typeof o.status === 'string' && o.object === 'dispute' ? o.status : null,
      livemode: event.livemode === true,
    }),
  };
}


async function fulfilCheckoutOrder(env, orderId, session, ctx) {
  const order = await one(env, 'SELECT * FROM checkout_orders WHERE id=?', orderId);
  if (!order || order.status !== 'paid' || order.fulfilment_status === 'completed') return;
  const items = JSON.parse(order.items || '[]');
  if (!items.length || !order.lead_id || !order.customer_id || !order.project_id || !order.quote_id || !order.status_token_hash) return;
  // Claim fulfilment atomically: event-ID deduplication alone cannot prevent
  // overlapping deliveries (or separate event IDs for the same checkout).
  const claim = await env.DB.prepare(
    "UPDATE checkout_orders SET fulfilment_status='processing',fulfilment_started_at=? WHERE id=? AND status='paid' AND (fulfilment_status='pending' OR (fulfilment_status='processing' AND fulfilment_started_at IS NOT NULL AND fulfilment_started_at<?))"
  ).bind(now(), order.id, new Date(Date.now() - 10 * 60 * 1000).toISOString()).run();
  if (!claim.meta.changes) return;

  const codes = items.map((x) => x.code);
  const serviceType = codes.some((x) => ['landing','starter_site','business_site','refresh','online_store'].includes(x)) ? 'website'
    : codes.some((x) => ['discord','discord_flows'].includes(x)) ? 'discord'
    : codes.some((x) => ['automation','ai_chatbot','mini_crm'].includes(x)) ? 'automation'
    : codes.includes('care') ? 'maintenance' : 'automation';
  const req = Object.fromEntries(items.map((x) => [x.code, x.requirements || {}]));
  const flat = Object.entries(req).flatMap(([code, fields]) => Object.entries(fields).map(([key,value]) => `${code} ${key}: ${value}`));
  const websiteReq = req.landing || req.starter_site || req.business_site || req.refresh || req.online_store || {};
  const intake = {
    goals: items.map((x) => x.name).join(', ') + (flat.length ? '\\n' + flat.join('\\n') : ''),
    pages: websiteReq.pages || '',
    colours: websiteReq.colours || websiteReq.style || websiteReq.branding || '',
    references: websiteReq.websiteUrl || '',
    discordNeeds: req.discord?.serverPurpose || req.discord_flows?.workflows || '',
    budget: 'unsure', timeline: 'flexible', requirements: req,
  };
  const timestamp = now();
  const contractTotal = order.contract_total;
  const deposit = contractTotal > 15000 && order.total < contractTotal ? order.total : 0;
  const projectTitle = `${order.business_name}: ${items.map((x) => x.name).join(', ').slice(0, 100)}`;
  const invoiceId = `stripe-order-${order.id}`;
  const invoiceKind = order.total < contractTotal ? 'deposit' : 'final';
  const invoiceNumber = `FD-${new Date().getUTCFullYear()}-${order.id.slice(0,8).toUpperCase()}`;
  try {
    await env.DB.batch([
    q(env, `INSERT OR IGNORE INTO leads (id,business_name,contact_name,email,service_type,source,intake,status_token_hash,score,stage,proposal,created_at,updated_at)
      VALUES (?,?,?,?,?,'checkout',?,?,100,'won',?,?,?)`,
      order.lead_id, order.business_name, order.contact_name, order.email, serviceType, JSON.stringify(intake), order.status_token_hash,
      `Paid checkout order ${order.id}. Scope: ${items.map((x) => x.name).join(', ')}.`, timestamp, timestamp),
    q(env, 'UPDATE leads SET customer_id=? WHERE id=?', order.customer_id, order.lead_id),
    q(env, 'INSERT OR IGNORE INTO customers (id,lead_id,business_name,contact_name,email,created_at) VALUES (?,?,?,?,?,?)',
      order.customer_id, order.lead_id, order.business_name, order.contact_name, order.email, timestamp),
    q(env, `INSERT OR IGNORE INTO quotes (id,lead_id,items,total,deposit,status,created_at,updated_at) VALUES (?,?,?,?,?,'accepted',?,?)`,
      order.quote_id, order.lead_id, JSON.stringify(items.map((x) => ({ code:x.code, name:x.name, amount:x.amount }))), contractTotal, deposit, timestamp, timestamp),
    q(env, 'INSERT OR IGNORE INTO projects (id,lead_id,customer_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
      order.project_id, order.lead_id, order.customer_id, serviceType, projectTitle, timestamp, timestamp),
    q(env, `INSERT OR IGNORE INTO invoices (id,number,project_id,customer_id,kind,amount,status,issued_at,created_at) VALUES (?,?,?,?,? ,?,'paid',?,?)`,
      invoiceId, invoiceNumber, order.project_id, order.customer_id, invoiceKind, order.total, timestamp, timestamp),
    q(env, 'INSERT OR IGNORE INTO payments (id,invoice_id,amount,method,reference,created_at) VALUES (?,?,? ,\'stripe\',?,?)',
      `stripe-payment-${order.id}`, invoiceId, order.total, session.id, timestamp),
    q(env, `UPDATE checkout_orders SET fulfilment_status='completed',fulfilment_started_at=NULL WHERE id=? AND status='paid' AND fulfilment_status='processing'`, order.id),
    auditStmt(env, 'stripe', 'checkout.fulfilled', `${order.id} -> ${order.project_id}`),
    ]);
  } catch (error) {
    await env.DB.prepare("UPDATE checkout_orders SET fulfilment_status='pending',fulfilment_started_at=NULL WHERE id=? AND fulfilment_status='processing'").bind(order.id).run();
    throw error;
  }
  if (ctx?.waitUntil) {
    ctx.waitUntil((async () => {
      try { await buildProject(env, order.project_id); await qaProject(env, order.project_id); }
      catch (error) { console.error('Automatic project build deferred to the scheduled agent:', error?.message || error); }
    })());
  }
}


export async function retryCheckoutFulfilment(env, ctx) {
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const rows = await env.DB.prepare(`SELECT id,stripe_session_id FROM checkout_orders
    WHERE status='paid' AND stripe_session_id IS NOT NULL
      AND (fulfilment_status='pending' OR (fulfilment_status='processing' AND (fulfilment_started_at IS NULL OR fulfilment_started_at<?)))
    ORDER BY paid_at LIMIT 3`).bind(staleBefore).all();
  let recovered = 0;
  for (const row of rows.results || []) {
    try {
      await fulfilCheckoutOrder(env, row.id, { id: row.stripe_session_id }, ctx);
      const state = await one(env, 'SELECT fulfilment_status FROM checkout_orders WHERE id=?', row.id);
      if (state?.fulfilment_status === 'completed') recovered++;
    } catch (error) {
      console.error('Scheduled checkout fulfilment retry failed:', row.id, error?.message || error);
    }
  }
  return recovered;
}

export async function handleStripeWebhook(request, env, ctx) {
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  if (!env.STRIPE_WEBHOOK_SECRET) return Response.json({ error: 'Webhook is not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > 256_000) return Response.json({ error: 'Payload too large' }, { status: 413 });
  const signature = request.headers.get('stripe-signature');
  if (!(await verifyStripeSignature(raw, signature, env.STRIPE_WEBHOOK_SECRET))) {
    return Response.json({ error: 'Invalid signature' }, { status: 400 });
  }
  let event;
  try { event = JSON.parse(raw); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  if (!event || event.object !== 'event' || typeof event.id !== 'string' || typeof event.type !== 'string' || !event.data?.object) {
    return Response.json({ error: 'Invalid event structure' }, { status: 400 });
  }
  if (!SUPPORTED.has(event.type)) return Response.json({ received: true, ignored: true });
  const s = summary(event);
  const orderId = typeof event.data.object?.metadata?.order_id === 'string' ? event.data.object.metadata.order_id : null;
  const result = await env.DB.prepare(
    'INSERT OR IGNORE INTO stripe_webhook_events (event_id,event_type,object_id,object_type,amount,currency,payment_status,customer_id,customer_email,payment_link_id,metadata,payload_summary,status,received_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
  ).bind(event.id,event.type,s.objectId,s.objectType,s.amount,s.currency,s.paymentStatus,s.customerId,s.customerEmail,s.paymentLinkId,s.metadata,s.payloadSummary,'pending_review',now()).run();
  const checkoutSession = event.data.object;
  let orderHandled = false;
  const isCheckoutSuccess = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type);
  const isCheckoutFailure = event.type === 'checkout.session.async_payment_failed';
  if ((isCheckoutSuccess || isCheckoutFailure) && orderId && typeof checkoutSession.id === 'string') {
    // Do not let a validly signed but unrelated/malformed session settle an order.
    // Match the order reference, exact amount and currency before attaching a
    // previously-unsaved session ID or changing the payment state.
    const order = await env.DB.prepare(
      'SELECT total,currency,stripe_session_id,status FROM checkout_orders WHERE id=?'
    ).bind(orderId).first();
    const matchesOrder = order
      && checkoutSession.object === 'checkout.session'
      && checkoutSession.client_reference_id === orderId
      && Number.isSafeInteger(checkoutSession.amount_total)
      && checkoutSession.amount_total === order.total
      && typeof checkoutSession.currency === 'string'
      && checkoutSession.currency.toLowerCase() === String(order.currency).toLowerCase()
      && (order.stripe_session_id === null || order.stripe_session_id === checkoutSession.id);
    if (matchesOrder && isCheckoutFailure) {
      await env.DB.prepare("UPDATE checkout_orders SET stripe_session_id=?, status='payment_failed' WHERE id=? AND (stripe_session_id IS NULL OR stripe_session_id=?) AND status!='paid'")
        .bind(checkoutSession.id, orderId, checkoutSession.id).run();
    }
    if (matchesOrder && isCheckoutSuccess && checkoutSession.payment_status === 'paid') {
      await env.DB.prepare("UPDATE checkout_orders SET stripe_session_id=?, status='paid', paid_at=?, stripe_customer_id=? WHERE id=? AND (stripe_session_id IS NULL OR stripe_session_id=?)")
        .bind(checkoutSession.id, now(), typeof checkoutSession.customer === 'string' ? checkoutSession.customer : null, orderId, checkoutSession.id).run();
      await fulfilCheckoutOrder(env, orderId, checkoutSession, ctx);
      orderHandled = (await one(env, 'SELECT fulfilment_status FROM checkout_orders WHERE id=?', orderId))?.fulfilment_status === 'completed';
    }
  }
  const hostingHandled = await applyHostingStripeEvent(env, event);
  if (orderHandled || hostingHandled) await env.DB.prepare("UPDATE stripe_webhook_events SET status='processed',processed_at=? WHERE event_id=?").bind(now(), event.id).run();
  if (result.meta.changes) {
    await env.DB.batch([
      auditStmt(env, 'stripe', 'webhook.received', `${event.type} ${event.id}`),
    ]);
  }
  return Response.json({ received: true, duplicate: !result.meta.changes });
}
