import { HOSTING_PLANS } from '../../../packages/shared/pricing.js';
import { q, one, now, uid, sha256 } from './lib.js';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const tokenHash = (token) => sha256(token);
const planFor = (code) => HOSTING_PLANS.find((p) => p.code === code);

export async function getPublicHostingSite(env, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{48,128}$/i.test(token)) return json({ error: 'This private hosting link is invalid.' }, 404);
  const site = await one(env, `SELECT hs.id,hs.slug,hs.status,hs.plan_code,hs.custom_domain,hs.custom_domain_status,
    p.title,l.business_name,sub.status AS subscription_status,sub.current_period_end,sub.cancel_at_period_end
    FROM hosted_sites hs JOIN projects p ON p.id=hs.project_id JOIN leads l ON l.id=p.lead_id
    LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id
    WHERE hs.manage_token_hash=?`, await tokenHash(token));
  if (!site) return json({ error: 'This private hosting link is invalid or has expired.' }, 404);
  return json({ site, plans: HOSTING_PLANS });
}

export async function createHostingCheckout(env, body, request) {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PUBLISHABLE_KEY) return json({ error: 'Online hosting checkout is not configured.' }, 503);
  const token = body?.token, plan = planFor(body?.planCode);
  if (!plan) return json({ error: 'Choose a valid hosting plan.' }, 400);
  const site = await one(env, `SELECT hs.id,hs.status,hs.manage_token_hash,l.email,sub.status AS subscription_status
    FROM hosted_sites hs JOIN projects p ON p.id=hs.project_id JOIN leads l ON l.id=p.lead_id
    LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id
    WHERE hs.manage_token_hash=?`, await tokenHash(String(token || '')));
  if (!site || site.status !== 'active') return json({ error: 'This website is not available for hosting changes.' }, 404);
  if (['active','trialing','past_due','unpaid'].includes(site.subscription_status || '')) return json({ error: 'A hosting subscription already exists. Use Manage billing instead.' }, 409);
  const origin = new URL(request.url).origin;
  const p = new URLSearchParams();
  p.set('mode', 'subscription');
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
  p.set('metadata[plan_code]', plan.code);
  p.set('subscription_data[metadata][hosting_site_id]', site.id);
  p.set('subscription_data[metadata][plan_code]', plan.code);
  // Stripe Tax is intentionally not enabled; the account's tax settings are left untouched.
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: p,
    });
  } catch { return json({ error: 'Could not contact Stripe. Please try again.' }, 502); }
  const session = await response.json().catch(() => ({}));
  if (!response.ok || !session.client_secret) return json({ error: 'Stripe could not start hosting checkout. Please try again.' }, 502);
  return json({ clientSecret: session.client_secret, publishableKey: env.STRIPE_PUBLISHABLE_KEY, amount: plan.monthly, plan: plan.name });
}

export async function createHostingPortal(env, body, request) {
  if (!env.STRIPE_SECRET_KEY) return json({ error: 'Billing management is not configured.' }, 503);
  const token = body?.token;
  const site = await one(env, `SELECT hs.id,hs.manage_token_hash,sub.stripe_customer_id,sub.status
    FROM hosted_sites hs LEFT JOIN hosting_subscriptions sub ON sub.hosted_site_id=hs.id WHERE hs.manage_token_hash=?`, await tokenHash(String(token || '')));
  if (!site) return json({ error: 'This private hosting link is invalid.' }, 404);
  if (!site.stripe_customer_id || !['active','trialing','past_due','unpaid'].includes(site.status || '')) return json({ error: 'There is no active billing account to manage yet.' }, 409);
  const origin = new URL(request.url).origin;
  const p = new URLSearchParams({ customer: site.stripe_customer_id, return_url: origin + '/hosting.html#' + token });
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: p,
    });
  } catch { return json({ error: 'Could not contact Stripe. Please try again.' }, 502); }
  const session = await response.json().catch(() => ({}));
  if (!response.ok || !session.url) return json({ error: 'Stripe billing management is not ready. Check the Customer Portal settings in Stripe.' }, 503);
  return json({ url: session.url });
}

export async function applyHostingStripeEvent(env, event) {
  const object = event?.data?.object || {};
  const type = event?.type;
  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    const meta = object.metadata || {};
    if (object.mode !== 'subscription' || !meta.hosting_site_id || !meta.plan_code || !object.subscription || !object.customer || object.payment_status !== 'paid') return false;
    const plan = planFor(meta.plan_code);
    if (!plan || object.currency !== 'gbp' || object.amount_total !== plan.monthly) return false;
    const site = await one(env, 'SELECT id FROM hosted_sites WHERE id=? AND status=\'active\'', meta.hosting_site_id);
    if (!site || object.client_reference_id !== site.id) return false;
    const timestamp = now();
    await env.DB.batch([
      q(env, `INSERT INTO hosting_subscriptions (id,hosted_site_id,stripe_customer_id,stripe_subscription_id,plan_code,status,created_at,updated_at)
        VALUES (?,?,?,?,?,'active',?,?)
        ON CONFLICT(hosted_site_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id,stripe_subscription_id=excluded.stripe_subscription_id,plan_code=excluded.plan_code,status='active',past_due_since=NULL,grace_until=NULL,updated_at=excluded.updated_at`,
        uid(), site.id, object.customer, object.subscription, plan.code, timestamp, timestamp),
      q(env, 'UPDATE hosted_sites SET plan_code=?,updated_at=? WHERE id=?', plan.code, timestamp, site.id),
    ]);
    return true;
  }
  const subscriptionId = typeof object.subscription === 'string' ? object.subscription : object.id;
  if (type === 'invoice.paid' && subscriptionId) {
    await q(env, `UPDATE hosting_subscriptions SET status='active',last_invoice_id=?,past_due_since=NULL,grace_until=NULL,updated_at=? WHERE stripe_subscription_id=?`, object.id || null, now(), subscriptionId).run();
    return true;
  }
  if (type === 'invoice.payment_failed' && subscriptionId) {
    const grace = new Date(Date.now() + 7 * 864e5).toISOString();
    await q(env, `UPDATE hosting_subscriptions SET status='past_due',last_invoice_id=?,past_due_since=COALESCE(past_due_since,?),grace_until=COALESCE(grace_until,?),updated_at=? WHERE stripe_subscription_id=?`, object.id || null, now(), grace, now(), subscriptionId).run();
    return true;
  }
  if (type === 'customer.subscription.created' || type === 'customer.subscription.updated' || type === 'customer.subscription.deleted') {
    const meta = object.metadata || {};
    const siteId = meta.hosting_site_id;
    const plan = planFor(meta.plan_code);
    const existing = await one(env, 'SELECT hosted_site_id FROM hosting_subscriptions WHERE stripe_subscription_id=?', object.id);
    const target = siteId || existing?.hosted_site_id;
    if (!target || !object.id) return false;
    const customerId = typeof object.customer === 'string' ? object.customer : null;
    if (!customerId) return false;
    const status = type === 'customer.subscription.deleted' ? 'canceled' : String(object.status || 'incomplete');
    const end = Number.isSafeInteger(object.current_period_end) ? new Date(object.current_period_end * 1000).toISOString() : null;
    const pastDue = status === 'past_due' ? now() : null;
    const grace = status === 'past_due' ? new Date(Date.now() + 7 * 864e5).toISOString() : null;
    await env.DB.batch([
      q(env, `INSERT INTO hosting_subscriptions (id,hosted_site_id,stripe_customer_id,stripe_subscription_id,plan_code,status,current_period_end,cancel_at_period_end,past_due_since,grace_until,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(hosted_site_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id,stripe_subscription_id=excluded.stripe_subscription_id,
        plan_code=COALESCE(excluded.plan_code,hosting_subscriptions.plan_code),status=excluded.status,current_period_end=excluded.current_period_end,
        cancel_at_period_end=excluded.cancel_at_period_end,past_due_since=CASE WHEN excluded.status='past_due' THEN COALESCE(hosting_subscriptions.past_due_since,excluded.past_due_since) ELSE NULL END,
        grace_until=CASE WHEN excluded.status='past_due' THEN COALESCE(hosting_subscriptions.grace_until,excluded.grace_until) ELSE NULL END,updated_at=excluded.updated_at`,
        uid(), target, customerId, object.id, plan?.code || 'starter', status, end, object.cancel_at_period_end ? 1 : 0, pastDue, grace, now(), now()),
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
