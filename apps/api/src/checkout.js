import { SERVICES, DEPOSIT_THRESHOLD, DEPOSIT_PERCENT } from '../../../packages/shared/pricing.js';
import { publicOrigin } from './lib.js';

const clean = (v, max = 200) => {
  if (typeof v !== 'string') throw new Error('Invalid checkout details');
  const s = v.trim();
  if (!s || s.length > max) throw new Error('Please complete all required checkout details');
  return s;
};
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function orderAccessToken(env, orderId) {
  const secret = env.AUTH_PEPPER || env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error('Customer status links are not configured');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('fox-order-status:' + orderId)));
}
async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

// Only accept known, bounded project fields. Never collect passwords or payment details.
const REQUIREMENTS = {
  landing: [['goals','What should the landing page achieve?',true,1000],['audience','Who is the target audience?',true,500],['style','Preferred style or example website',false,1000]],
  starter_site: [['pages','Which pages do you need?',true,500],['businessInfo','Describe the business and its services',true,1200],['style','Preferred style, colours or example sites',false,1000]],
  business_site: [['pages','Which pages and features do you need?',true,700],['businessInfo','Describe the business, services and audience',true,1500],['style','Preferred style, colours or example sites',false,1000]],
  refresh: [['websiteUrl','Current website URL',true,500],['changes','What should be improved?',true,1200],['style','Examples or preferred style',false,800]],
  discord: [['serverPurpose','What is the server for?',true,800],['channels','Channels, roles and permissions needed',true,1000]],
  discord_flows: [['serverPurpose','What is the server for?',true,800],['workflows','Which onboarding, support or automation flows do you need?',true,1200]],
  automation: [['task','Which repetitive task should be automated?',true,1000],['tools','Which apps or tools are involved?',true,700]],
  care: [['websiteUrl','Website URL',true,500],['tasks','What ongoing checks or edits do you need?',true,800]],
  seo: [['websiteUrl','Website URL',true,500],['location','Target location and audience',true,500]],
  rush: [['deadline','When do you need the work by?',true,200],['project','Which project is this for?',true,500]],
  social_media_pack: [['industry','What industry is the business in?',true,300],['audience','Who are you trying to reach?',true,500],['platforms','Which platforms should the posts target?',true,300],['style','Brand voice, colours or examples',true,800]],
  branding_pack: [['industry','What does the business do?',true,500],['style','Preferred logo style and brand feel',true,700],['colours','Preferred colours (or say no preference)',true,300],['tagline','Tagline or wording to include (if any)',false,300]],
  google_business: [['businessCategory','Business category and services',true,500],['serviceArea','Business address or service area',true,700],['hours','Opening hours',true,500]],
  ai_chatbot: [['websiteUrl','Website URL (if available)',false,500],['businessInfo','Describe the business and what the bot should help with',true,1200],['faqs','Common customer questions and answers',true,1500],['tone','How should the chatbot sound?',true,300]],
  online_store: [['products','List up to 10 products with names, prices and descriptions',true,2000],['platform','Preferred store platform (or no preference)',true,300],['delivery','Delivery, collection and returns requirements',true,800],['branding','Brand colours or website example',false,700]],
  email_marketing: [['audience','Who will receive the emails?',true,500],['campaignGoal','What should the campaign achieve?',true,700],['offer','What product, service or offer should it promote?',true,700],['tone','Preferred tone of voice',true,300]],
  business_templates: [['templates','Which templates do you need?',true,500],['branding','Business name and preferred branding',true,500]],
  mini_crm: [['workflow','Describe how you currently manage leads and customers',true,1000],['customerFields','What customer details should be tracked?',true,700],['stages','What are your sales stages?',true,500]],
};
const safeRequirements = (selected, input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Please complete the project questions for each selected service.');
  const result = {};
  for (const item of selected) {
    const schema = REQUIREMENTS[item.code] || [['goals','What would you like us to deliver?',true,1200]];
    const supplied = input[item.code];
    if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) throw new Error('Please complete the project questions for ' + item.name + '.');
    const cleanFields = {};
    for (const [key, label, required, max] of schema) {
      const value = supplied[key];
      if (required && (typeof value !== 'string' || !value.trim())) throw new Error('Please answer: ' + label);
      if (value !== undefined && value !== '') {
        if (typeof value !== 'string' || value.length > max) throw new Error('Please check: ' + label);
        cleanFields[key] = value.trim();
      }
    }
    result[item.code] = cleanFields;
  }
  return result;
};

export function buildCheckoutParams({ orderId, email, items, origin, paymentKind = 'full' }) {
  const recurring = items.length === 1 && items[0].monthly;
  const p = new URLSearchParams();
  p.set('mode', recurring ? 'subscription' : 'payment');
  p.set('ui_mode', 'embedded_page');
  p.set('return_url', origin + '/checkout.html?session_id={CHECKOUT_SESSION_ID}');
  p.set('customer_email', email);
  p.set('client_reference_id', orderId);
  items.forEach((item, i) => {
    const prefix = `line_items[${i}]`;
    p.set(prefix + '[quantity]', '1');
    p.set(prefix + '[price_data][currency]', 'gbp');
    p.set(prefix + '[price_data][unit_amount]', String(paymentKind === 'deposit' ? Math.round(item.min * DEPOSIT_PERCENT / 100) : item.min));
    p.set(prefix + '[price_data][product_data][name]', item.name);
    p.set(prefix + '[price_data][product_data][description]', item.blurb);
    if (item.monthly) p.set(prefix + '[price_data][recurring][interval]', 'month');
  });
  p.set('metadata[order_id]', orderId);
  p.set('metadata[payment_kind]', paymentKind);
  if (recurring) p.set('subscription_data[metadata][order_id]', orderId);
  else p.set('payment_intent_data[metadata][order_id]', orderId);
  return p;
}

export async function createEmbeddedCheckout(env, body, request) {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PUBLISHABLE_KEY) {
    return json({ error: 'Online checkout is being prepared. Please contact us for an invoice.' }, 503);
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 5) {
    return json({ error: 'Choose between one and five services.' }, 400);
  }
  const selected = [];
  const seen = new Set();
  for (const code of body.items) {
    if (['discord', 'discord_flows'].includes(code)) return json({ error: 'This service is no longer available for new orders.' }, 400);
    const service = SERVICES.find((s) => s.code === code);
    if (!service || seen.has(code)) return json({ error: 'One of the selected services is unavailable.' }, 400);
    seen.add(code); selected.push(service);
  }
  if (selected.some((s) => s.monthly) && selected.length !== 1) {
    return json({ error: 'Website Care is purchased separately from one-off services.' }, 400);
  }
  let email, contactName, businessName;
  try {
    email = clean(body.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address');
    contactName = clean(body.contactName, 100);
    businessName = clean(body.businessName, 100);
  } catch (e) { return json({ error: e.message }, 400); }

  let requirements;
  try { requirements = safeRequirements(selected, body.requirements); }
  catch (e) { return json({ error: e.message }, 400); }

  // Limit repeated public checkout-session creation for the same email.
  // The email is normalized above and the existing (email, created_at) index
  // keeps this check inexpensive without storing client IP addresses.
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS attempts FROM checkout_orders WHERE email=? AND created_at>?"
  ).bind(email, new Date(Date.now() - 60 * 60 * 1000).toISOString()).first();
  if ((recent?.attempts || 0) >= 5) {
    return json({ error: 'Too many checkout attempts for this email. Please wait an hour or contact us for help.' }, 429);
  }

  const orderId = crypto.randomUUID();
  const leadId = crypto.randomUUID(), customerId = crypto.randomUUID(), projectId = crypto.randomUUID(), quoteId = crypto.randomUUID();
  const statusToken = await orderAccessToken(env, orderId);
  const statusTokenHash = await digest(statusToken);
  const createdAt = new Date().toISOString();
  const contractTotal = selected.reduce((sum, s) => sum + s.min, 0);
  const paymentKind = selected.some(s => s.monthly) ? 'subscription' : contractTotal > DEPOSIT_THRESHOLD ? 'deposit' : 'full';
  const total = paymentKind === 'deposit' ? Math.round(contractTotal * DEPOSIT_PERCENT / 100) : contractTotal;
  const items = selected.map(({ code, name, min, monthly }) => ({ code, name, amount: min, monthly: !!monthly, requirements: requirements[code] }));
  await env.DB.prepare('INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,created_at,lead_id,customer_id,project_id,quote_id,status_token_hash,fulfilment_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(orderId, email, contactName, businessName, JSON.stringify(items), total, contractTotal, 'gbp', 'pending_payment', createdAt, leadId, customerId, projectId, quoteId, statusTokenHash, 'pending').run();

  const origin = publicOrigin(request);
  const params = buildCheckoutParams({ orderId, email, items: selected, origin, paymentKind });
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params,
    });
  } catch {
    await env.DB.prepare("UPDATE checkout_orders SET status='checkout_error' WHERE id=?").bind(orderId).run();
    return json({ error: 'We could not reach the payment provider. Please try again.' }, 502);
  }
  const session = await response.json().catch(() => ({}));
  if (!response.ok || !session.client_secret || !session.id) {
    await env.DB.prepare("UPDATE checkout_orders SET status='checkout_error' WHERE id=?").bind(orderId).run();
    return json({ error: 'Secure checkout could not be started. Please try again or contact us.' }, 502);
  }
  await env.DB.prepare('UPDATE checkout_orders SET stripe_session_id=? WHERE id=?').bind(session.id, orderId).run();
  return json({
    clientSecret: session.client_secret,
    publishableKey: env.STRIPE_PUBLISHABLE_KEY,
    orderId,
    amount: total,
    contractTotal,
    paymentKind,
    currency: 'GBP',
    items,
  });
}

export async function getCheckoutOrder(env, sessionId) {
  if (typeof sessionId !== 'string' || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return json({ error: 'Order not found' }, 404);
  const row = await env.DB.prepare('SELECT id,email,business_name,items,total,contract_total,status,created_at,paid_at FROM checkout_orders WHERE stripe_session_id=?').bind(sessionId).first();
  if (!row) return json({ error: 'Order not found' }, 404);
  const statusUrl = row.status === 'paid' ? '/status.html#' + await orderAccessToken(env, row.id) : null;
  return json({ order: { id: row.id, businessName: row.business_name, items: JSON.parse(row.items), total: row.total, contractTotal: row.contract_total, status: row.status, createdAt: row.created_at, paidAt: row.paid_at, statusUrl } });
}
