import { domainRecord } from './domains.js';
import { HOSTING_PLANS } from '../../../packages/shared/pricing.js';
import { q, one, now, uid, sha256, fail, publicOrigin } from './lib.js';

const tokenHash = (token) => sha256(token);
const planFor = (code) => HOSTING_PLANS.find((p) => p.code === code);

export async function getPublicHostingSite(env, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{48,128}$/i.test(token)) fail(404, 'This private hosting link is invalid.');
  const site = await one(env, `SELECT hs.id,hs.slug,hs.status,hs.plan_code,hs.custom_domain,hs.custom_domain_status,
    p.title,l.business_name,sub.status AS subscription_status,sub.current_period_end,sub.cancel_at_period_end,sub.grace_until
    FROM hosted_sites hs JOIN projects p ON p.id=hs.project_id JOIN leads l ON l.id=p.lead_id
    LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id
    WHERE hs.manage_token_hash=?`, await tokenHash(token));
  if (!site) fail(404, 'This private hosting link is invalid or has expired.');
  const usage = await one(env, `SELECT COUNT(*) AS files,COALESCE(SUM(length(CAST(content AS BLOB))),0) AS bytes
    FROM deliverables WHERE project_id=(SELECT project_id FROM hosted_sites WHERE id=?)`, site.id);
  const domainCheck = site.custom_domain && site.custom_domain_status !== 'active' ? await domainRecord(env, site.id, site.custom_domain) : null;
  return { site, domainCheck, plans: HOSTING_PLANS, usage: { files: usage?.files || 0, bytes: usage?.bytes || 0 } };
}

export async function createHostingCheckout(env, body, request) {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PUBLISHABLE_KEY) fail(503, 'Online hosting checkout is not configured.');
  const token = body?.token, plan = planFor(body?.planCode);
  if (!plan) fail(400, 'Choose a valid hosting plan.');
  const site = await one(env, `SELECT hs.id,hs.project_id,hs.status,hs.manage_token_hash,l.email,sub.status AS subscription_status
    FROM hosted_sites hs JOIN projects p ON p.id=hs.project_id JOIN leads l ON l.id=p.lead_id
    LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id
    WHERE hs.manage_token_hash=?`, await tokenHash(String(token || '')));
  if (!site || site.status !== 'active') fail(404, 'This website is not available for hosting changes.');
  if (['incomplete','active','trialing','past_due','unpaid'].includes(site.subscription_status || '')) fail(409, 'A hosting subscription already exists or is processing. Use Manage billing instead.');
  const usage = await one(env, 'SELECT COUNT(*) AS files,COALESCE(SUM(length(CAST(content AS BLOB))),0) AS bytes FROM deliverables WHERE project_id=?', site.project_id);
  if ((usage?.files || 0) > plan.maxFiles || (usage?.bytes || 0) > plan.maxBytes) fail(409, 'This website is larger than the selected plan allows. Choose a higher hosting plan or ask Fox Digital to optimise the files.');
  const intentId = uid();
  const timestamp = now();
  const stripeExpiresAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
  const expiresAt = new Date((stripeExpiresAt + 60) * 1000).toISOString();
  const reservation = await q(env, `INSERT INTO hosting_checkout_intents (id,hosted_site_id,plan_code,status,expires_at,created_at,updated_at)
    VALUES (?,?,?,'pending',?,?,?)
    ON CONFLICT(hosted_site_id) DO UPDATE SET id=excluded.id,plan_code=excluded.plan_code,status='pending',
      stripe_session_id=NULL,expires_at=excluded.expires_at,created_at=excluded.created_at,updated_at=excluded.updated_at
    WHERE hosting_checkout_intents.status='failed' OR hosting_checkout_intents.expires_at<=?
       OR EXISTS (SELECT 1 FROM hosting_subscriptions WHERE hosted_site_id=excluded.hosted_site_id AND status='canceled')`,
    intentId, site.id, plan.code, expiresAt, timestamp, timestamp, timestamp).run();
  if (!reservation.meta.changes) fail(409, 'A hosting checkout is already being prepared for this website. Please wait a few minutes and try again.');
  const origin = publicOrigin(request);
  const p = new URLSearchParams();
  p.set('mode', 'subscription');
  p.set('expires_at', String(stripeExpiresAt));
  p.set('ui_mode', 'embedded_page');
  p.set('return_url', origin + '/hosting.html?session_id={CHECKOUT_SESSION_ID}#' + token);
  p.set('customer_email', site.email);
  p.set('client_reference_id', site.id);
  p.set('line_items[0][quantity]', '1');
  p.set('line_items[0][price_data][currency]', 'gbp');
  p.set('line_items[0][price_data][unit_amount]', String(plan.monthly));
  p.set('line_items[0][price_data][product_data][name]', 'Fox Digital ' + plan.name + ' Hosting');
  p.set('line_items[0][price_data][product_data][description]', plan.description);
  p.set('line_items[0][price_data][recurring][interval]', 'month');
  p.set('metadata[hosting_site_id]', site.id);
  p.set('metadata[hosting_checkout_intent_id]', intentId);
  p.set('metadata[plan_code]', plan.code);
  p.set('subscription_data[metadata][hosting_site_id]', site.id);
  p.set('subscription_data[metadata][hosting_checkout_intent_id]', intentId);
  p.set('subscription_data[metadata][plan_code]', plan.code);
  // Stripe Tax is intentionally not enabled; the account's tax settings are left untouched.
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: p,
    });
  } catch {
    await q(env, "UPDATE hosting_checkout_intents SET status='failed',updated_at=? WHERE id=? AND status='pending'", now(), intentId).run();
    fail(502, 'Could not contact Stripe. Please try again.');
  }
  const session = await response.json().catch(() => ({}));
  if (!response.ok || !session.client_secret || typeof session.id !== 'string') {
    await q(env, "UPDATE hosting_checkout_intents SET status='failed',updated_at=? WHERE id=? AND status='pending'", now(), intentId).run();
    fail(502, 'Stripe could not start hosting checkout. Please try again.');
  }
  await q(env, "UPDATE hosting_checkout_intents SET stripe_session_id=?,status='created',updated_at=? WHERE id=? AND status='pending'", session.id, now(), intentId).run();
  return { clientSecret: session.client_secret, publishableKey: env.STRIPE_PUBLISHABLE_KEY, amount: plan.monthly, plan: plan.name };
}

export async function createHostingPortal(env, body, request) {
  if (!env.STRIPE_SECRET_KEY) fail(503, 'Billing management is not configured.');
  const token = body?.token;
  const site = await one(env, `SELECT hs.id,hs.manage_token_hash,sub.stripe_customer_id,sub.status
    FROM hosted_sites hs LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id WHERE hs.manage_token_hash=?`, await tokenHash(String(token || '')));
  if (!site) fail(404, 'This private hosting link is invalid.');
  if (!site.stripe_customer_id || !['active','trialing','past_due','unpaid'].includes(site.status || '')) fail(409, 'There is no active billing account to manage yet.');
  const origin = publicOrigin(request);
  const p = new URLSearchParams({ customer: site.stripe_customer_id, return_url: origin + '/hosting.html#' + token });
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: p,
    });
  } catch { fail(502, 'Could not contact Stripe. Please try again.'); }
  const session = await response.json().catch(() => ({}));
  if (!response.ok || !session.url) fail(503, 'Stripe billing management is not ready. Check the Customer Portal settings in Stripe.');
  return { url: session.url };
}

export async function applyHostingStripeEvent(env, event) {
  const object = event?.data?.object || {};
  const type = event?.type;
  if (type === 'checkout.session.expired') {
    const meta = object.metadata || {};
    if (!meta.hosting_checkout_intent_id || !meta.hosting_site_id || typeof object.id !== 'string') return false;
    const expired = await q(env, "UPDATE hosting_checkout_intents SET stripe_session_id=?,status='failed',updated_at=? WHERE id=? AND hosted_site_id=? AND (stripe_session_id IS NULL OR stripe_session_id=?) AND status IN ('pending','created')",
      object.id, now(), meta.hosting_checkout_intent_id, meta.hosting_site_id, object.id).run();
    return expired.meta.changes > 0;
  }
  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    const meta = object.metadata || {};
    if (object.mode !== 'subscription' || !meta.hosting_site_id || !meta.plan_code || !object.subscription || !object.customer || object.payment_status !== 'paid') return false;
    const plan = planFor(meta.plan_code);
    if (!plan || object.currency !== 'gbp' || object.amount_total !== plan.monthly) return false;
    const site = await one(env, 'SELECT id,project_id,slug FROM hosted_sites WHERE id=? AND status=\'active\'', meta.hosting_site_id);
    if (!site || object.client_reference_id !== site.id) return false;
    if (!meta.hosting_checkout_intent_id) return false;
    const intent = await one(env, `SELECT id,status,stripe_session_id FROM hosting_checkout_intents
      WHERE id=? AND hosted_site_id=? AND plan_code=?`, meta.hosting_checkout_intent_id, site.id, plan.code);
    if (!intent || !['pending','created','completed'].includes(intent.status)
      || (intent.stripe_session_id && intent.stripe_session_id !== object.id)) return false;
    const bound = await q(env, `UPDATE hosting_checkout_intents SET stripe_session_id=?,status='completed',updated_at=?
      WHERE id=? AND hosted_site_id=? AND (stripe_session_id IS NULL OR stripe_session_id=?) AND status IN ('pending','created','completed')`,
      object.id, now(), intent.id, site.id, object.id).run();
    if (!bound.meta.changes) return false;
    const existingForSite = await one(env, 'SELECT stripe_customer_id,stripe_subscription_id,status FROM hosting_subscriptions WHERE hosted_site_id=?', site.id);
    if (existingForSite && (existingForSite.status !== 'canceled' || existingForSite.stripe_subscription_id === object.subscription)) return false;
    const timestamp = now();
    const eventCreated = Number.isSafeInteger(event?.created) ? event.created : Math.floor(Date.now() / 1000);
    const subscriptionWrite = existingForSite
      ? q(env, `UPDATE hosting_subscriptions SET stripe_customer_id=?,stripe_subscription_id=?,plan_code=?,status='active',
          current_period_end=NULL,cancel_at_period_end=0,last_invoice_id=NULL,past_due_since=NULL,grace_until=NULL,
          last_stripe_event_created=?,updated_at=? WHERE hosted_site_id=? AND status='canceled' AND stripe_subscription_id=?`,
          object.customer, object.subscription, plan.code, eventCreated, timestamp, site.id, existingForSite.stripe_subscription_id)
      : q(env, `INSERT INTO hosting_subscriptions (id,hosted_site_id,stripe_customer_id,stripe_subscription_id,plan_code,status,last_stripe_event_created,created_at,updated_at)
          VALUES (?,?,?,?,?,'active',?,?,?)`,
          uid(), site.id, object.customer, object.subscription, plan.code, eventCreated, timestamp, timestamp);
    const results = await env.DB.batch([
      subscriptionWrite,
      q(env, "UPDATE hosted_sites SET plan_code=?,status='active',updated_at=? WHERE id=?", plan.code, timestamp, site.id),
      q(env, 'INSERT OR IGNORE INTO website_deployments (id,project_id,url,host,created_at) VALUES (?,?,?,?,?)', 'hosting-' + site.id, site.project_id, 'https://fox-digital.quinnlanfox20.workers.dev/hosted/' + site.slug + '/', 'fox-digital.quinnlanfox20.workers.dev', timestamp),
    ]);
    if (!results[0]?.meta?.changes) return false;
    return true;
  }
  const subscriptionId = typeof object.subscription === 'string' ? object.subscription : object.id;
  const eventCreated = Number.isSafeInteger(event?.created) ? event.created : Math.floor(Date.now() / 1000);
  if ((type === 'invoice.paid' || type === 'invoice.payment_failed') && subscriptionId) {
    // Invoice events must match both the subscription and its originally-bound
    // Stripe customer. A signed but misrouted invoice must not change access.
    const customerId = typeof object.customer === 'string' ? object.customer : null;
    if (!customerId) return false;
    const existing = await one(env, 'SELECT stripe_customer_id,status,last_stripe_event_created FROM hosting_subscriptions WHERE stripe_subscription_id=?', subscriptionId);
    if (!existing || existing.stripe_customer_id !== customerId || existing.status === 'canceled'
      || (existing.last_stripe_event_created != null && Number(existing.last_stripe_event_created) > eventCreated)) return false;
    if (type === 'invoice.paid') {
      const updated = await q(env, `UPDATE hosting_subscriptions SET status='active',last_invoice_id=?,past_due_since=NULL,grace_until=NULL,last_stripe_event_created=?,updated_at=?
        WHERE stripe_subscription_id=? AND stripe_customer_id=? AND status!='canceled' AND COALESCE(last_stripe_event_created,0)<=?`,
        object.id || null, eventCreated, now(), subscriptionId, customerId, eventCreated).run();
      return updated.meta.changes > 0;
    }
    const grace = new Date(Date.now() + 7 * 864e5).toISOString();
    const updated = await q(env, `UPDATE hosting_subscriptions SET status='past_due',last_invoice_id=?,past_due_since=COALESCE(past_due_since,?),grace_until=COALESCE(grace_until,?),last_stripe_event_created=?,updated_at=?
      WHERE stripe_subscription_id=? AND stripe_customer_id=? AND status!='canceled' AND COALESCE(last_stripe_event_created,0)<=?`,
      object.id || null, now(), grace, eventCreated, now(), subscriptionId, customerId, eventCreated).run();
    return updated.meta.changes > 0;
  }
  if (type === 'customer.subscription.created' || type === 'customer.subscription.updated' || type === 'customer.subscription.deleted') {
    const meta = object.metadata || {};
    const siteId = meta.hosting_site_id;
    const plan = planFor(meta.plan_code);
    const existing = await one(env, 'SELECT hosted_site_id,stripe_customer_id,status FROM hosting_subscriptions WHERE stripe_subscription_id=?', object.id);
    const target = siteId || existing?.hosted_site_id;
    if (!target || !object.id) return false;
    const customerId = typeof object.customer === 'string' ? object.customer : null;
    if (!customerId) return false;
    // Never let subscription metadata move an existing Stripe subscription
    // between customer sites or silently replace its Stripe customer.
    if (existing && (existing.hosted_site_id !== target || existing.stripe_customer_id !== customerId)) return false;
    // A new subscription must originate from a checkout intent created for
    // this exact site and plan. This also supports subscription.created arriving
    // before checkout.session.completed, because the intent is reserved first.
    if (!existing) {
      if (!meta.hosting_checkout_intent_id || !plan) return false;
      const intent = await one(env, `SELECT id,status FROM hosting_checkout_intents
        WHERE id=? AND hosted_site_id=? AND plan_code=?`,
        meta.hosting_checkout_intent_id, target, plan.code);
      if (!intent || !['pending','created','completed'].includes(intent.status)) return false;
    }
    const status = type === 'customer.subscription.deleted' ? 'canceled' : String(object.status || 'incomplete');
    // Cancellation is terminal for this Stripe subscription ID. A genuine
    // restart must arrive as a new reserved checkout/subscription.
    if (existing?.status === 'canceled' && status !== 'canceled') return false;
    const eventCreated = Number.isSafeInteger(event?.created) ? event.created : Math.floor(Date.now() / 1000);
    const latest = await one(env, 'SELECT last_stripe_event_created FROM hosting_subscriptions WHERE stripe_subscription_id=?', object.id);
    if (latest?.last_stripe_event_created != null && Number(latest.last_stripe_event_created) > eventCreated) return false;
    const end = Number.isSafeInteger(object.current_period_end) ? new Date(object.current_period_end * 1000).toISOString() : null;
    const pastDue = status === 'past_due' ? now() : null;
    const grace = status === 'past_due' ? new Date(Date.now() + 7 * 864e5).toISOString() : null;
    await env.DB.batch([
      q(env, `INSERT INTO hosting_subscriptions (id,hosted_site_id,stripe_customer_id,stripe_subscription_id,plan_code,status,current_period_end,cancel_at_period_end,past_due_since,grace_until,last_stripe_event_created,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(hosted_site_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id,stripe_subscription_id=excluded.stripe_subscription_id,
        plan_code=COALESCE(excluded.plan_code,hosting_subscriptions.plan_code),status=excluded.status,current_period_end=excluded.current_period_end,
        cancel_at_period_end=excluded.cancel_at_period_end,past_due_since=CASE WHEN excluded.status='past_due' THEN COALESCE(hosting_subscriptions.past_due_since,excluded.past_due_since) ELSE NULL END,
        grace_until=CASE WHEN excluded.status='past_due' THEN COALESCE(hosting_subscriptions.grace_until,excluded.grace_until) ELSE NULL END,
        last_stripe_event_created=excluded.last_stripe_event_created,updated_at=excluded.updated_at`,
        uid(), target, customerId, object.id, plan?.code || 'starter', status, end, object.cancel_at_period_end ? 1 : 0, pastDue, grace, eventCreated, now(), now()),
      q(env, 'UPDATE hosted_sites SET plan_code=?,updated_at=? WHERE id=?', plan?.code || 'starter', now(), target),
    ]);
    return true;
  }
  return false;
}

export async function expireHostingGrace(env) {
  await q(env, `UPDATE hosting_subscriptions SET status='unpaid',updated_at=? WHERE status='past_due' AND grace_until IS NOT NULL AND grace_until<=?`, now(), now()).run();
}

export function normalizeCustomDomain(value) {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase().replace(/\.$/, '');
  if (host.length > 253 || host.includes('://') || host.includes('/') || host.includes(':') || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  if (host.endsWith('.workers.dev') || host === 'localhost') return null;
  return host;
}
