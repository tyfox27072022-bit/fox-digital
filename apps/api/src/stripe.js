import { auditStmt, fail, getSettings, now, one, q, run, safeEqual, sha256, uid } from './lib.js';
import { resendReady, sendResendEmail } from './resend.js';
import { issuePaidDiscordOrderKey } from './discord.js';

const enc = new TextEncoder();
const unixNow = () => Math.floor(Date.now() / 1000);
const stringId = (value) => (typeof value === 'string' ? value : value?.id || null);

export function stripeStatus(env) {
  const key = String(env.STRIPE_SECRET_KEY || '');
  const keyIsLive = /^(sk|rk)_live_/.test(key);
  const keyIsTest = /^(sk|rk)_test_/.test(key);
  const liveMode = env.STRIPE_MODE === 'live';
  const api = liveMode && keyIsLive;
  return {
    ready: api && !!env.STRIPE_WEBHOOK_SECRET,
    mode: liveMode ? 'live' : 'disabled',
    api,
    webhook: !!env.STRIPE_WEBHOOK_SECRET,
    testKeyRejected: keyIsTest,
  };
}

function requireLiveStripe(env) {
  const status = stripeStatus(env);
  if (!status.api) fail(503, status.testKeyRejected
    ? 'Fox Digital is configured for live Stripe only. Add a live Stripe API key.'
    : 'Live Stripe is not configured. Add the live API and webhook secrets in Cloudflare.');
  if (!status.webhook) fail(503, 'Live Stripe webhook signing secret is not configured in Cloudflare.');
}

export async function stripeApi(env, path, params = {}, { method = 'POST', idempotencyKey, fetcher = fetch } = {}) {
  requireLiveStripe(env);
  const headers = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  let body;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(params).toString();
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const response = await fetcher(`https://api.stripe.com${path}`, { method, headers, body });
  let payload = {};
  try { payload = await response.json(); } catch {}
  if (!response.ok) {
    console.error('Stripe API request failed', response.status, payload?.error?.type || 'unknown');
    fail(502, 'Stripe could not complete the request. Check the live key permissions and Stripe account settings.');
  }
  return payload;
}

function checkoutIdempotencyKey(prefix) {
  return `fox-${prefix}-${Math.floor(Date.now() / 30_000)}`;
}

async function siteOrigin(env, requestUrl) {
  const settings = await getSettings(env);
  const origin = settings.site_url ? new URL(settings.site_url).origin : new URL(requestUrl).origin;
  return origin;
}

export async function createInvoiceCheckout(env, invoiceId, requestUrl, { statusToken } = {}) {
  requireLiveStripe(env);
  const invoice = await one(env, `SELECT i.*, p.title, c.email,
      (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid
    FROM invoices i JOIN projects p ON p.id=i.project_id
    LEFT JOIN customers c ON c.id=i.customer_id WHERE i.id=?`, invoiceId);
  if (!invoice) fail(404, 'Invoice not found');
  if (invoice.status !== 'issued') fail(409, 'Only issued invoices can receive online payment links');
  const amountDue = invoice.amount - invoice.paid;
  if (amountDue <= 0) fail(409, 'This invoice is already paid');
  const timestamp = unixNow();
  if (invoice.stripe_checkout_session_id) {
    const current = await stripeApi(env, `/v1/checkout/sessions/${encodeURIComponent(invoice.stripe_checkout_session_id)}`, {}, { method: 'GET' });
    if (current.status === 'open' && current.expires_at > timestamp && invoice.stripe_checkout_amount === amountDue) {
      return { url: current.url, reused: true, expiresAt: current.expires_at };
    }
    if (current.status === 'open' && current.expires_at > timestamp) {
      await stripeApi(env, `/v1/checkout/sessions/${encodeURIComponent(current.id)}/expire`, {});
    } else if (current.status === 'complete') {
      fail(409, 'Stripe is confirming the existing payment. Refresh the invoice status in a moment.');
    }
  }
  const origin = await siteOrigin(env, requestUrl);
  const returnPath = statusToken
    ? `/checkout.html`
    : `/payment.html`;
  const returnFragment = statusToken ? `#${encodeURIComponent(statusToken)}` : '';
  const params = {
    mode: 'payment',
    client_reference_id: invoice.id,
    success_url: `${origin}${returnPath}?stripe=success&session_id={CHECKOUT_SESSION_ID}${returnFragment}`,
    cancel_url: `${origin}${returnPath}?stripe=cancelled${returnFragment}`,
    'line_items[0][price_data][currency]': 'gbp',
    'line_items[0][price_data][unit_amount]': String(amountDue),
    'line_items[0][price_data][product_data][name]': `Fox Digital invoice ${invoice.number}`,
    'line_items[0][price_data][product_data][description]': `${invoice.title} (${invoice.kind === 'deposit' ? '50% deposit' : 'balance on delivery'})`,
    'metadata[fox_invoice_id]': invoice.id,
    'metadata[fox_customer_id]': invoice.customer_id || '',
    'payment_intent_data[metadata][fox_invoice_id]': invoice.id,
  };
  if (invoice.email) params.customer_email = invoice.email;
  const session = await stripeApi(env, '/v1/checkout/sessions', params, { idempotencyKey: checkoutIdempotencyKey(`invoice-${invoice.id}-${amountDue}`) });
  if (!session.url || !session.id || !String(session.url).startsWith('https://checkout.stripe.com/')) fail(502, 'Stripe returned an invalid checkout link');
  await env.DB.batch([
    q(env, 'UPDATE invoices SET stripe_checkout_session_id=?, stripe_checkout_url=?, stripe_checkout_expires_at=?, stripe_checkout_amount=? WHERE id=? AND status=\'issued\'', session.id, session.url, session.expires_at || null, amountDue, invoice.id),
    auditStmt(env, 'owner', 'stripe.invoice_checkout_created', `${invoice.number} ${amountDue}`),
  ]);
  return { url: session.url, reused: false, expiresAt: session.expires_at || null };
}

export async function createSiteCareCheckout(env, { customerId, projectId, amount, email, token, requestUrl }) {
  requireLiveStripe(env);
  if (!Number.isSafeInteger(amount) || amount < 100 || amount > 100_000) fail(400, 'Site care price is invalid');
  const active = await one(env, "SELECT stripe_subscription_id FROM stripe_subscriptions WHERE customer_id=? AND status IN ('active','trialing','past_due') LIMIT 1", customerId);
  if (active) fail(409, 'Site care is already set up. Use Manage site care to update it.');
  const prior = await one(env, 'SELECT * FROM stripe_subscription_checkouts WHERE project_id=?', projectId);
  const timestamp = unixNow();
  if (prior?.checkout_session_id && prior.expires_at > timestamp + 60) {
    const current = await stripeApi(env, `/v1/checkout/sessions/${encodeURIComponent(prior.checkout_session_id)}`, {}, { method: 'GET' });
    if (current.status === 'open' && current.url) return { url: current.url, reused: true };
    if (current.status === 'complete') fail(409, 'Stripe is confirming the existing subscription. Refresh your status page in a moment.');
  }
  const origin = await siteOrigin(env, requestUrl);
  const customer = await one(env, 'SELECT stripe_customer_id FROM stripe_customers WHERE customer_id=?', customerId);
  const params = {
    mode: 'subscription',
    client_reference_id: customerId,
    success_url: `${origin}/status.html?site-care=started#${encodeURIComponent(token)}`,
    cancel_url: `${origin}/status.html#${encodeURIComponent(token)}`,
    'line_items[0][price_data][currency]': 'gbp',
    'line_items[0][price_data][unit_amount]': String(amount),
    'line_items[0][price_data][recurring][interval]': 'month',
    'line_items[0][price_data][product_data][name]': 'Fox Digital site care',
    'line_items[0][price_data][product_data][description]': 'Monthly website checks, small edits and backups',
    'subscription_data[trial_period_days]': '30',
    'subscription_data[metadata][fox_customer_id]': customerId,
    'subscription_data[metadata][fox_project_id]': projectId,
    'subscription_data[metadata][fox_monthly_amount]': String(amount),
    'metadata[fox_customer_id]': customerId,
    'metadata[fox_project_id]': projectId,
    'metadata[fox_monthly_amount]': String(amount),
  };
  if (customer?.stripe_customer_id) params.customer = customer.stripe_customer_id;
  else if (email) params.customer_email = email;
  const session = await stripeApi(env, '/v1/checkout/sessions', params, { idempotencyKey: checkoutIdempotencyKey(`care-${projectId}-${amount}`) });
  if (!session.url || !session.id || !String(session.url).startsWith('https://checkout.stripe.com/')) fail(502, 'Stripe returned an invalid checkout link');
  await run(env, `INSERT INTO stripe_subscription_checkouts (project_id, customer_id, checkout_session_id, checkout_url, expires_at, created_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET customer_id=excluded.customer_id, checkout_session_id=excluded.checkout_session_id,
    checkout_url=excluded.checkout_url, expires_at=excluded.expires_at, created_at=excluded.created_at`,
  projectId, customerId, session.id, session.url, session.expires_at || timestamp + 86400, now());
  return { url: session.url, reused: false };
}

export async function createCustomerPortal(env, { customerId, token, requestUrl }) {
  requireLiveStripe(env);
  const customer = await one(env, 'SELECT stripe_customer_id FROM stripe_customers WHERE customer_id=?', customerId);
  if (!customer?.stripe_customer_id) fail(409, 'No Stripe site care account is connected yet');
  const origin = await siteOrigin(env, requestUrl);
  const session = await stripeApi(env, '/v1/billing_portal/sessions', {
    customer: customer.stripe_customer_id,
    return_url: `${origin}/status.html#${encodeURIComponent(token)}`,
  }, { idempotencyKey: checkoutIdempotencyKey(`portal-${customerId}`) });
  if (!session.url || !String(session.url).startsWith('https://billing.stripe.com/')) fail(502, 'Stripe returned an invalid customer portal link');
  return { url: session.url };
}

export async function createCustomerPortalForStripeId(env, stripeCustomerId, requestUrl) {
  requireLiveStripe(env);
  if (!/^cus_[A-Za-z0-9]+$/.test(stripeCustomerId || '')) fail(404, 'Subscription not found');
  const origin = await siteOrigin(env, requestUrl);
  const session = await stripeApi(env, '/v1/billing_portal/sessions', {
    customer: stripeCustomerId,
    return_url: origin + '/account.html',
  }, { idempotencyKey: checkoutIdempotencyKey('account-portal-' + stripeCustomerId) });
  if (!session.url || !String(session.url).startsWith('https://billing.stripe.com/')) fail(502, 'Stripe returned an invalid customer portal link');
  return { url: session.url };
}

function hex(bytes) { return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join(''); }

export async function verifyStripeSignature(rawBody, signatureHeader, secret, timestampNow = unixNow()) {
  if (!signatureHeader || !secret) return false;
  const parts = signatureHeader.split(',').map((item) => item.split('='));
  const timestamps = parts.filter(([key]) => key === 't').map(([, value]) => Number(value)).filter(Number.isFinite);
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value).filter((value) => /^[a-f0-9]{64}$/i.test(value));
  const timestamp = timestamps[0];
  if (!timestamp || Math.abs(timestampNow - timestamp) > 300 || !signatures.length) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${rawBody}`)));
  return signatures.some((signature) => safeEqual(digest, signature.toLowerCase()));
}

async function storeCustomer(env, customerId, stripeCustomerId) {
  if (!customerId || !stripeCustomerId) return;
  await run(env, `INSERT INTO stripe_customers (customer_id, stripe_customer_id, created_at, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(customer_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id, updated_at=excluded.updated_at`, customerId, stripeCustomerId, now(), now());
}

async function storeSubscription(env, subscription, eventCreated, fallbackMetadata = {}) {
  const customerId = subscription.metadata?.fox_customer_id || fallbackMetadata.fox_customer_id;
  const projectId = subscription.metadata?.fox_project_id || fallbackMetadata.fox_project_id;
  const stripeCustomerId = stringId(subscription.customer);
  if (!customerId || !stripeCustomerId || !subscription.id) return;
  const amount = Number(subscription.items?.data?.[0]?.price?.unit_amount || subscription.metadata?.fox_monthly_amount || fallbackMetadata.fox_monthly_amount || 0);
  await storeCustomer(env, customerId, stripeCustomerId);
  await run(env, `INSERT INTO stripe_subscriptions (stripe_subscription_id, customer_id, project_id, stripe_customer_id, status, monthly_amount, event_created, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(stripe_subscription_id) DO UPDATE SET customer_id=excluded.customer_id, project_id=excluded.project_id,
    stripe_customer_id=excluded.stripe_customer_id, status=excluded.status, monthly_amount=excluded.monthly_amount,
    event_created=excluded.event_created, updated_at=excluded.updated_at
    WHERE excluded.event_created >= stripe_subscriptions.event_created`,
  subscription.id, customerId, projectId || null, stripeCustomerId, subscription.status || 'incomplete', amount, eventCreated || 0, now(), now());
}

async function recordInvoicePayment(env, session, event) {
  if (session.payment_status !== 'paid') return null;
  const invoiceId = session.metadata?.fox_invoice_id;
  const paymentIntentId = stringId(session.payment_intent);
  const amount = Number(session.amount_total);
  if (!invoiceId || !paymentIntentId || !Number.isSafeInteger(amount) || amount <= 0) return null;
  const invoice = await one(env, `SELECT i.id, i.number, i.amount, i.status,
      (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid
    FROM invoices i WHERE i.id=?`, invoiceId);
  if (!invoice || invoice.status !== 'issued' || amount > invoice.amount - invoice.paid) {
    await run(env, 'INSERT OR IGNORE INTO audit_logs (id, actor, action, detail, created_at) VALUES (?,?,?,?,?)', uid(), 'stripe', 'stripe.payment_needs_review', `${invoiceId} ${paymentIntentId} ${amount}`, now());
    return null;
  }
  await env.DB.batch([
    q(env, `INSERT OR IGNORE INTO payments (id, invoice_id, amount, method, reference, created_at, stripe_payment_intent_id)
      VALUES (?,?,?,'stripe',?,?,?)`, uid(), invoiceId, amount, paymentIntentId, now(), paymentIntentId),
    q(env, `UPDATE invoices SET status='paid' WHERE id=? AND status='issued'
      AND (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=?) >= amount`, invoiceId, invoiceId),
    q(env, 'INSERT OR IGNORE INTO owner_notifications (id,payment_intent_id,invoice_id,invoice_number,amount_pence,currency,email_status,created_at) VALUES (?,?,?,?,?,?,?,?)', uid(), paymentIntentId, invoiceId, invoice.number, amount, 'gbp', 'pending', now()),
    auditStmt(env, 'stripe', 'stripe.payment_received', invoice.number + ' ' + amount + ' ' + paymentIntentId),
  ]);
  return paymentIntentId;
}

export async function sendOwnerPaymentNotice(env, paymentIntentId) {
  const notice = await one(env, 'SELECT * FROM owner_notifications WHERE payment_intent_id=?', paymentIntentId);
  if (!notice || notice.email_status === 'sent') return { emailStatus: notice?.email_status || 'missing' };
  if (!resendReady(env) || !env.OWNER_EMAIL) {
    await run(env, "UPDATE owner_notifications SET email_status='not_configured' WHERE payment_intent_id=? AND email_status!='sent'", paymentIntentId);
    return { emailStatus: 'not_configured' };
  }
  const amount = (notice.amount_pence / 100).toFixed(2);
  try {
    await sendResendEmail(env, {
      to: [env.OWNER_EMAIL],
      subject: 'Fox Digital payment received: invoice ' + notice.invoice_number,
      text: 'A payment of GBP ' + amount + ' was received for Fox Digital invoice ' + notice.invoice_number + '. Sign in to the owner dashboard to review the order.',
      html: '<p>A payment of <strong>GBP ' + amount + '</strong> was received for Fox Digital invoice <strong>' + notice.invoice_number + '</strong>.</p><p>Sign in to the owner dashboard to review the order.</p>',
      idempotencyKey: 'fox-payment-notice/' + notice.payment_intent_id,
    });
    await run(env, "UPDATE owner_notifications SET email_status='sent', email_sent_at=? WHERE payment_intent_id=? AND email_status!='sent'", now(), paymentIntentId);
  } catch {
    await run(env, "UPDATE owner_notifications SET email_status='failed' WHERE payment_intent_id=? AND email_status!='sent'", paymentIntentId);
  }
  const updated = await one(env, 'SELECT email_status FROM owner_notifications WHERE payment_intent_id=?', paymentIntentId);
  return { emailStatus: updated?.email_status || 'missing' };
}

export async function handleStripeWebhook(request, env, executionContext) {
  if (!env.STRIPE_WEBHOOK_SECRET || env.STRIPE_MODE !== 'live') fail(503, 'Live Stripe webhook is not configured');
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 1_000_000) fail(413, 'Webhook request is too large');
  const rawBody = await request.text();
  if (rawBody.length > 1_000_000) fail(413, 'Webhook request is too large');
  const verified = await verifyStripeSignature(rawBody, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET);
  if (!verified) fail(400, 'Invalid Stripe signature');
  let event;
  try { event = JSON.parse(rawBody); } catch { fail(400, 'Invalid Stripe event'); }
  if (!event?.id || !event?.type || !event?.data?.object) fail(400, 'Invalid Stripe event');
  if (await one(env, 'SELECT event_id FROM stripe_events WHERE event_id=?', event.id)) return { received: true, duplicate: true };
  const object = event.data.object;
  let paymentIntentId = null;
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (object.mode === 'payment') paymentIntentId = await recordInvoicePayment(env, object, event);
    if (object.mode === 'subscription' && object.subscription) {
      await storeCustomer(env, object.metadata?.fox_customer_id, stringId(object.customer));
      await run(env, `INSERT INTO stripe_subscriptions (stripe_subscription_id, customer_id, project_id, stripe_customer_id, status, monthly_amount, event_created, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(stripe_subscription_id) DO NOTHING`,
      stringId(object.subscription), object.metadata?.fox_customer_id, object.metadata?.fox_project_id || null, stringId(object.customer), 'incomplete', Number(object.metadata?.fox_monthly_amount || 0), event.created || 0, now(), now());
    }
  }
  if (event.type.startsWith('customer.subscription.') && object.id) await storeSubscription(env, object, event.created);
  if (event.type === 'invoice.payment_failed') {
    const stripeCustomerId = stringId(object.customer);
    if (stripeCustomerId) await run(env, `UPDATE stripe_subscriptions SET status='past_due', updated_at=? WHERE stripe_customer_id=?`, now(), stripeCustomerId);
  }
  await run(env, 'INSERT OR IGNORE INTO stripe_events (event_id, event_type, received_at) VALUES (?,?,?)', event.id, event.type, now());
  if (paymentIntentId) {
    const notice = sendOwnerPaymentNotice(env, paymentIntentId);
    const discordKey = event.type.startsWith('checkout.session.') && object.mode === 'payment'
      ? issuePaidDiscordOrderKey(env, object.metadata?.fox_invoice_id).catch(() => ({ issued: false }))
      : Promise.resolve({ issued: false });
    const background = Promise.all([notice, discordKey]);
    if (executionContext?.waitUntil) executionContext.waitUntil(background);
    else await background;
  }
  return { received: true };
}

export async function findClientByToken(env, token) {
  const tokenHash = await sha256(token);
  return one(env, `SELECT l.id AS lead_id, l.email, l.customer_id, p.id AS project_id
    FROM leads l LEFT JOIN projects p ON p.lead_id=l.id WHERE l.status_token_hash=?`, tokenHash);
}
