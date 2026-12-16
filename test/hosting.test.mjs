import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { HOSTING_PLANS } from '../packages/shared/pricing.js';
import { createHostingCheckout, createHostingPortal, expireHostingGrace } from '../apps/api/src/hosting.js';
import { runStep } from '../apps/api/src/agents.js';

const envForTest = () => ({
  DB: createD1().migrate(),
  AUTH_PEPPER: 'hosting-test-pepper-at-least-32-characters-long',
  STRIPE_WEBHOOK_SECRET: 'whsec_hosting_test',
  STRIPE_SECRET_KEY: 'sk_test_not_called',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_not_called',
});
const hash = async (value) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sendEvent(env, event, ctx) {
  const timestamp = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify(event);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + '.' + raw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return worker.fetch(new Request('https://fox.example/api/stripe/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': 't=' + timestamp + ',v1=' + sig }, body: raw,
  }), env, ctx);
}

test('a confirmed one-off Stripe checkout creates a customer, accepted quote and project exactly once', async () => {
  const env = envForTest();
  const ids = { order:'order_auto_1', lead:'lead_auto_1', customer:'customer_auto_1', project:'project_auto_1', quote:'quote_auto_1' };
  const items = [{ code:'landing', name:'Landing Page', amount:7500, monthly:false, requirements:{goals:'Promote our bakery',audience:'Local customers'} }];
  await env.DB.prepare(`INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,created_at,lead_id,customer_id,project_id,quote_id,status_token_hash,fulfilment_status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(ids.order,'buyer@example.com','Buyer','Example Bakery',JSON.stringify(items),7500,7500,'gbp','pending_payment',new Date().toISOString(),ids.lead,ids.customer,ids.project,ids.quote,'a'.repeat(64),'pending').run();
  const event = { id:'evt_auto_1', object:'event', type:'checkout.session.completed', livemode:true, data:{object:{
    id:'cs_auto_1',object:'checkout.session',mode:'payment',client_reference_id:ids.order,amount_total:7500,currency:'gbp',payment_status:'paid',customer:'cus_auto_1',metadata:{order_id:ids.order}
  }}};
  // Different Stripe event IDs can describe the same checkout. Deliver them
  // concurrently and assert only one request schedules the project build.
  const duplicateDelivery = { ...event, id:'evt_auto_1_duplicate' };
  let scheduledBuilds = 0;
  const ctx = { waitUntil() { scheduledBuilds += 1; } };
  const responses = await Promise.all([
    sendEvent(env,event,ctx),
    sendEvent(env,duplicateDelivery,ctx),
  ]);
  assert.deepEqual(responses.map((response) => response.status),[200,200]);
  assert.equal(scheduledBuilds,1,'only the atomic fulfilment claimant may schedule a build');
  const order = await env.DB.prepare('SELECT status,fulfilment_status,stripe_customer_id FROM checkout_orders WHERE id=?').bind(ids.order).first();
  assert.deepEqual({status:order.status,fulfilment:order.fulfilment_status,customer:order.stripe_customer_id},{status:'paid',fulfilment:'completed',customer:'cus_auto_1'});
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM leads WHERE id=?').bind(ids.lead).first()).n,1);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM customers WHERE id=?').bind(ids.customer).first()).n,1);
  assert.equal((await env.DB.prepare('SELECT status FROM quotes WHERE id=?').bind(ids.quote).first()).status,'accepted');
  assert.equal((await env.DB.prepare('SELECT type FROM projects WHERE id=?').bind(ids.project).first()).type,'website');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id=?').bind('stripe-order-'+ids.order).first()).n,1);
});

test('hosting subscription events control access, renewals, grace periods and custom domains', async () => {
  const env = envForTest();
  const token = 'b'.repeat(64);
  const tokenHash = await hash(token);
  const stamp = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO leads (id,business_name,contact_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('lead_host_1','Example Bakery','Buyer','buyer@example.com','website','checkout','{}',stamp,stamp),
    env.DB.prepare('INSERT INTO customers (id,lead_id,business_name,contact_name,email,created_at) VALUES (?,?,?,?,?,?)').bind('cust_host_1','lead_host_1','Example Bakery','Buyer','buyer@example.com',stamp),
    env.DB.prepare('INSERT INTO projects (id,lead_id,customer_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind('proj_host_1','lead_host_1','cust_host_1','website','Example Bakery Website',stamp,stamp),
    env.DB.prepare('INSERT INTO deliverables (id,project_id,path,content,updated_at) VALUES (?,?,?,?,?)').bind('file_host_1','proj_host_1','index.html','<!doctype html><html><body>Hosted bakery site</body></html>',stamp),
    env.DB.prepare('INSERT INTO deliverables (id,project_id,path,content,updated_at) VALUES (?,?,?,?,?)').bind('file_host_svg_1','proj_host_1','logo.svg','<svg xmlns="http://www.w3.org/2000/svg"><script>window.compromised=true</script></svg>',stamp),
    env.DB.prepare("INSERT INTO hosted_sites (id,project_id,slug,status,plan_code,created_at,updated_at,manage_token_hash) VALUES (?,?,?,'active','pending',?,?,?)").bind('site_host_1','proj_host_1','example-bakery',stamp,stamp,tokenHash),
  ]);
  await env.DB.prepare(`INSERT INTO hosting_checkout_intents (id,hosted_site_id,plan_code,status,expires_at,created_at,updated_at)
    VALUES (?,?,?,'created',?,?,?)`).bind('intent_host_1','site_host_1','business',new Date(Date.now()+86400000).toISOString(),stamp,stamp).run();
  const sessionEvent = {id:'evt_host_checkout',object:'event',type:'checkout.session.completed',livemode:true,data:{object:{
    id:'cs_host_1',object:'checkout.session',mode:'subscription',client_reference_id:'site_host_1',amount_total:1999,currency:'gbp',payment_status:'paid',
    customer:'cus_host_1',subscription:'sub_host_1',metadata:{hosting_site_id:'site_host_1',plan_code:'business',hosting_checkout_intent_id:'intent_host_1'}
  }}};
  const unreservedSession = {...sessionEvent,id:'evt_host_unreserved',data:{object:{
    ...sessionEvent.data.object,metadata:{hosting_site_id:'site_host_1',plan_code:'business'}
  }}};
  assert.equal((await sendEvent(env,unreservedSession)).status,200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).n,0,
    'a paid-looking session without a matching reservation cannot activate hosting');

  assert.equal((await sendEvent(env,sessionEvent)).status,200);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).status,'active');
  assert.equal((await env.DB.prepare('SELECT plan_code FROM hosted_sites WHERE id=?').bind('site_host_1').first()).plan_code,'business');
  const customerInfo = await worker.fetch(new Request('https://fox.example/api/public/hosting/site',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token})}),env);
  assert.equal(customerInfo.status,200);
  assert.equal((await customerInfo.json()).site.business_name,'Example Bakery');
  const accountResponse = await worker.fetch(new Request('https://fox.example/api/public/hosting/site',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token})}),env);
  const accountData = await accountResponse.json();
  assert.deepEqual(accountData.usage,{files:2,bytes:Buffer.byteLength('<!doctype html><html><body>Hosted bakery site</body></html>')+Buffer.byteLength('<svg xmlns="http://www.w3.org/2000/svg"><script>window.compromised=true</script></svg>')});
  assert.ok(Object.hasOwn(accountData.site,'grace_until'));
  const liveUrl='https://fox.example/hosted/example-bakery/';
  const hostedResponse = await worker.fetch(new Request(liveUrl),env);
  assert.equal(hostedResponse.status,200);
  const hostedCsp = hostedResponse.headers.get('content-security-policy') || '';
  assert.match(hostedCsp,/sandbox allow-scripts allow-forms allow-popups/,
    'customer HTML on the shared Workers origin must run in an opaque sandboxed origin');
  assert.doesNotMatch(hostedCsp,/sandbox[^;]*allow-same-origin/,
    'customer content must never receive same-origin privileges');
  const svgResponse = await worker.fetch(new Request('https://fox.example/hosted/example-bakery/logo.svg'),env);
  assert.equal(svgResponse.status,200);
  assert.match(svgResponse.headers.get('content-security-policy') || '',/sandbox allow-scripts allow-forms allow-popups/,
    'SVG documents must also be isolated because browsers can execute embedded scripts');

  const failed = {id:'evt_host_failed',object:'event',type:'invoice.payment_failed',livemode:true,data:{object:{id:'in_host_1',object:'invoice',subscription:'sub_host_1',customer:'cus_host_1',currency:'gbp',amount_paid:0}}};
  assert.equal((await sendEvent(env,failed)).status,200);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).status,'past_due');
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,200,'website stays online during the 7-day grace period');

  await env.DB.prepare("UPDATE hosting_subscriptions SET grace_until='2000-01-01T00:00:00.000Z' WHERE hosted_site_id=?").bind('site_host_1').run();
  await expireHostingGrace(env);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).status,'unpaid');
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,404);

  const paid = {id:'evt_host_paid',object:'event',type:'invoice.paid',livemode:true,data:{object:{id:'in_host_2',object:'invoice',subscription:'sub_host_1',customer:'cus_host_1',currency:'gbp',amount_paid:1999}}};
  assert.equal((await sendEvent(env,paid)).status,200);
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,200);

  const domainRequest = await worker.fetch(new Request('https://fox.example/api/public/hosting/domain',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token,domain:'www.example-bakery.co.uk'})}),env);
  assert.equal(domainRequest.status,200);
  await env.DB.prepare("UPDATE hosted_sites SET custom_domain_status='active' WHERE id='site_host_1'").run();
  const custom = await worker.fetch(new Request('https://www.example-bakery.co.uk/'),env);
  assert.equal(custom.status,200);
  assert.match(await custom.text(),/Hosted bakery site/);

  // A downgrade must suspend the custom hostname without deleting its mapping.
  const downgrade = {id:'evt_host_downgrade',object:'event',type:'customer.subscription.updated',created:2500000000,livemode:true,data:{object:{
    id:'sub_host_1',object:'subscription',customer:'cus_host_1',status:'active',
    metadata:{hosting_site_id:'site_host_1',plan_code:'starter'}
  }}};
  assert.equal((await sendEvent(env,downgrade)).status,200);
  assert.equal((await env.DB.prepare('SELECT plan_code,custom_domain,custom_domain_status FROM hosted_sites WHERE id=?').bind('site_host_1').first()).custom_domain,'www.example-bakery.co.uk');
  assert.equal((await env.DB.prepare('SELECT custom_domain_status FROM hosted_sites WHERE id=?').bind('site_host_1').first()).custom_domain_status,'active',
    'downgrade preserves the configured domain mapping for a future eligible upgrade');
  assert.equal((await worker.fetch(new Request('https://www.example-bakery.co.uk/'),env)).status,404,
    'a starter-plan downgrade must suspend custom-domain serving');
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,200,
    'the standard hosted URL remains available while the subscription is active');

  const reupgrade = {id:'evt_host_reupgrade',object:'event',type:'customer.subscription.updated',created:2500000001,livemode:true,data:{object:{
    id:'sub_host_1',object:'subscription',customer:'cus_host_1',status:'active',
    metadata:{hosting_site_id:'site_host_1',plan_code:'business'}
  }}};
  assert.equal((await sendEvent(env,reupgrade)).status,200);
  assert.equal((await worker.fetch(new Request('https://www.example-bakery.co.uk/'),env)).status,200,
    'restoring an eligible plan re-enables the preserved custom-domain mapping');

  // A plan downgrade cannot continue serving a site whose stored files exceed
  // the lower plan's quotas. Existing files are retained for a future upgrade.
  await env.DB.batch(Array.from({length:19},(_,i)=>env.DB.prepare(
    'INSERT INTO deliverables (id,project_id,path,content,updated_at) VALUES (?,?,?,?,?)'
  ).bind('quota_file_'+i,'proj_host_1','extra-'+i+'.txt','x',stamp)));
  const quotaDowngrade = {...reupgrade,id:'evt_host_quota_downgrade',created:2500000002,data:{object:{
    ...reupgrade.data.object,metadata:{hosting_site_id:'site_host_1',plan_code:'starter'}
  }}};
  assert.equal((await sendEvent(env,quotaDowngrade)).status,200);
  assert.equal((await env.DB.prepare('SELECT plan_code FROM hosted_sites WHERE id=?').bind('site_host_1').first()).plan_code,'starter',
    'the subscription update must persist the downgraded plan');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM deliverables WHERE project_id=?').bind('proj_host_1').first()).n,21,
    'the quota fixture contains more than the Starter file allowance');
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,404,
    'Starter must not serve a website whose file count exceeds its plan quota');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM deliverables WHERE project_id=?').bind('proj_host_1').first()).n,21,
    'downgrade retains customer files rather than deleting them');

  const deleted = {id:'evt_host_deleted',object:'event',type:'customer.subscription.deleted',livemode:true,data:{object:{id:'sub_host_1',object:'subscription',customer:'cus_host_1',status:'canceled',metadata:{hosting_site_id:'site_host_1',plan_code:'business'}}}};
  const orderedDelete = {...deleted,created:3000000000};
  assert.equal((await sendEvent(env,orderedDelete)).status,200);
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,404);

  const staleUpdate = {...deleted,id:'evt_host_stale_update',type:'customer.subscription.updated',created:2999999999,data:{object:{
    ...deleted.data.object,status:'active'
  }}};
  assert.equal((await sendEvent(env,staleUpdate)).status,200);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).status,'canceled',
    'an older subscription update cannot undo a later cancellation');

  const sameSecondUpdate = {...deleted,id:'evt_host_same_second',type:'customer.subscription.updated',created:3000000000,data:{object:{
    ...deleted.data.object,status:'active'
  }}};
  assert.equal((await sendEvent(env,sameSecondUpdate)).status,200);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).status,'canceled',
    'a same-second update cannot reverse terminal cancellation');

  const lateInvoice = {id:'evt_host_late_invoice',object:'event',type:'invoice.paid',created:3000000001,livemode:true,data:{object:{
    id:'in_host_late',object:'invoice',subscription:'sub_host_1',customer:'cus_host_1',currency:'gbp',amount_paid:1999
  }}};
  assert.equal((await sendEvent(env,lateInvoice)).status,200);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first()).status,'canceled',
    'a late invoice event cannot reactivate a canceled subscription');
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,404);
  const cancelledDomainRequest = await worker.fetch(new Request('https://fox.example/api/public/hosting/domain',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({token,domain:'new.example-bakery.co.uk'})
  }),env);
  assert.equal(cancelledDomainRequest.status,409,
    'a cancelled hosting subscription cannot request or change a custom domain');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({id:'cs_host_restart',client_secret:'secret_host_restart'});
  try {
    const restarted = await createHostingCheckout(env,{token,planCode:'business'},new Request('https://fox.example/api/public/hosting/checkout',{method:'POST'}));
    assert.equal(restarted.clientSecret,'secret_host_restart');
  } finally { globalThis.fetch = originalFetch; }
  const restartIntent = await env.DB.prepare('SELECT id,status,stripe_session_id FROM hosting_checkout_intents WHERE hosted_site_id=?').bind('site_host_1').first();
  assert.equal(restartIntent.status,'created');
  assert.equal(restartIntent.stripe_session_id,'cs_host_restart');
  const restartPaid = {id:'evt_host_restart_paid',object:'event',type:'checkout.session.completed',livemode:true,created:3000000002,data:{object:{
    id:'cs_host_restart',object:'checkout.session',mode:'subscription',client_reference_id:'site_host_1',amount_total:1999,currency:'gbp',payment_status:'paid',
    customer:'cus_host_1',subscription:'sub_host_2',metadata:{hosting_site_id:'site_host_1',plan_code:'business',hosting_checkout_intent_id:restartIntent.id}
  }}};
  assert.equal((await sendEvent(env,restartPaid)).status,200);
  const restartedSubscription = await env.DB.prepare('SELECT stripe_subscription_id,status,plan_code FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_host_1').first();
  assert.equal(restartedSubscription.stripe_subscription_id,'sub_host_2');
  assert.equal(restartedSubscription.status,'active');
  assert.equal(restartedSubscription.plan_code,'business');
  assert.equal((await worker.fetch(new Request(liveUrl),env)).status,200,'a fresh paid subscription restores hosting after cancellation');

});

test('hosting billing portal is created only for the customer bound to the private site token', async () => {
  const env = envForTest();
  const token = 'g'.repeat(64);
  const stamp = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO leads (id,business_name,contact_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('lead_portal_1','Portal Bakery','Buyer','portal@example.com','website','checkout','{}',stamp,stamp),
    env.DB.prepare('INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?)').bind('proj_portal_1','lead_portal_1','website','Portal Bakery',stamp,stamp),
    env.DB.prepare("INSERT INTO hosted_sites (id,project_id,slug,status,plan_code,created_at,updated_at,manage_token_hash) VALUES (?,?,?,'active','business',?,?,?)").bind('site_portal_1','proj_portal_1','portal-bakery',stamp,stamp,await hash(token)),
    env.DB.prepare("INSERT INTO hosting_subscriptions (id,hosted_site_id,stripe_customer_id,stripe_subscription_id,plan_code,status,created_at,updated_at) VALUES (?,?,?,?,?,'active',?,?)").bind('subrow_portal_1','site_portal_1','cus_portal_1','sub_portal_1','business',stamp,stamp),
  ]);
  const originalFetch = globalThis.fetch;
  let requestBody;
  globalThis.fetch = async (_url, options) => {
    requestBody = new URLSearchParams(options.body);
    return Response.json({url:'https://billing.stripe.com/session/test_portal'});
  };
  try {
    const result = await createHostingPortal(env,{token},new Request('https://fox.example/api/public/hosting/portal'));
    assert.equal(result.url,'https://billing.stripe.com/session/test_portal');
    assert.equal(requestBody.get('customer'),'cus_portal_1');
    assert.equal(requestBody.get('return_url'),'https://fox.example/hosting.html#'+token);
  } finally {
    globalThis.fetch = originalFetch;
  }

  await env.DB.prepare("UPDATE hosting_subscriptions SET status='canceled' WHERE hosted_site_id=?").bind('site_portal_1').run();
  let blocked = false;
  try { await createHostingPortal(env,{token},new Request('https://fox.example/api/public/hosting/portal')); }
  catch (error) { blocked = error?.status === 409; }
  assert.equal(blocked,true,'cancelled subscriptions cannot create a billing portal session');
});

test('hosting plan prices and quotas are defined in GBP pence', () => {
  assert.deepEqual(HOSTING_PLANS.map((p) => [p.code,p.monthly,p.maxFiles,p.maxBytes]), [
    ['starter',999,20,1500000],['business',1999,40,4000000],['premium',2999,40,8000000],
  ]);
});


test('a paid project remains durably recoverable by the scheduled builder if the immediate build wake-up is lost', async () => {
  const env = envForTest();
  const ids = { order:'order_recovery_1', lead:'lead_recovery_1', customer:'customer_recovery_1', project:'project_recovery_1', quote:'quote_recovery_1' };
  const items = [{ code:'landing', name:'Landing Page', amount:7500, monthly:false, requirements:{goals:'Promote our bakery',audience:'Local customers'} }];
  await env.DB.prepare(`INSERT INTO checkout_orders (id,email,contact_name,business_name,items,total,contract_total,currency,status,created_at,lead_id,customer_id,project_id,quote_id,status_token_hash,fulfilment_status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(ids.order,'buyer@example.com','Buyer','Recovery Bakery',JSON.stringify(items),7500,7500,'gbp','pending_payment',new Date().toISOString(),ids.lead,ids.customer,ids.project,ids.quote,'c'.repeat(64),'pending').run();
  const event = { id:'evt_recovery_1', object:'event', type:'checkout.session.completed', livemode:true, data:{object:{
    id:'cs_recovery_1',object:'checkout.session',mode:'payment',client_reference_id:ids.order,amount_total:7500,currency:'gbp',payment_status:'paid',customer:'cus_recovery_1',metadata:{order_id:ids.order}
  }}};
  // Simulate the Worker losing its in-memory waitUntil wake-up. The project
  // row is already committed as draft and the scheduled builder can recover it.
  // Without a waitUntil context, this unit-test invocation cannot start the
  // best-effort wake-up; the durable scheduled builder must recover the work.
  assert.equal((await sendEvent(env,event)).status,200);
  // Model a process interruption before any build output is committed.
  await env.DB.prepare("UPDATE projects SET status='draft' WHERE id=?").bind(ids.project).run();
  await env.DB.prepare('DELETE FROM deliverables WHERE project_id=?').bind(ids.project).run();
  const result = await runStep(env,'build','test-cron');
  assert.equal(result.status,'done');
  assert.equal((await env.DB.prepare('SELECT status FROM projects WHERE id=?').bind(ids.project).first()).status,'built');
  assert.ok((await env.DB.prepare('SELECT COUNT(*) AS n FROM deliverables WHERE project_id=?').bind(ids.project).first()).n > 0);
});


test('hosting checkout reservation prevents concurrent duplicate Stripe sessions and binds the webhook', async () => {
  const env = envForTest();
  const token = 'd'.repeat(64);
  const tokenHash = await hash(token);
  const stamp = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO leads (id,business_name,contact_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('lead_intent_1','Intent Bakery','Buyer','buyer@example.com','website','checkout','{}',stamp,stamp),
    env.DB.prepare('INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?)').bind('proj_intent_1','lead_intent_1','website','Intent Bakery',stamp,stamp),
    env.DB.prepare("INSERT INTO hosted_sites (id,project_id,slug,status,plan_code,created_at,updated_at,manage_token_hash) VALUES (?,?,?,'active','free',?,?,?)").bind('site_intent_1','proj_intent_1','intent-bakery',stamp,stamp,tokenHash),
    env.DB.prepare('INSERT INTO deliverables (id,project_id,path,content,updated_at) VALUES (?,?,?,?,?)').bind('file_intent_1','proj_intent_1','index.html','<html>Bakery</html>',stamp),
  ]);
  const originalFetch = globalThis.fetch;
  let stripeCalls = 0;
  globalThis.fetch = async () => {
    stripeCalls += 1;
    return Response.json({ id:'cs_intent_1', client_secret:'secret_intent_1' });
  };
  let outcomes;
  try {
    const request = new Request('https://fox.example/api/public/hosting/checkout',{method:'POST'});
    outcomes = await Promise.allSettled([
      createHostingCheckout(env,{token,planCode:'starter'},request),
      createHostingCheckout(env,{token,planCode:'starter'},request),
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(stripeCalls,1,'only the reservation winner may call Stripe');
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length,1);
  assert.equal(outcomes.filter((x) => x.status === 'rejected' && x.reason?.status === 409).length,1);
  const intent = await env.DB.prepare('SELECT id,status,stripe_session_id FROM hosting_checkout_intents WHERE hosted_site_id=?').bind('site_intent_1').first();
  assert.deepEqual({status:intent.status,session:intent.stripe_session_id},{status:'created',session:'cs_intent_1'});

  const paid = {id:'evt_intent_paid',object:'event',type:'checkout.session.completed',livemode:true,data:{object:{
    id:'cs_intent_1',object:'checkout.session',mode:'subscription',client_reference_id:'site_intent_1',amount_total:999,currency:'gbp',payment_status:'paid',
    customer:'cus_intent_1',subscription:'sub_intent_1',metadata:{hosting_site_id:'site_intent_1',plan_code:'starter',hosting_checkout_intent_id:intent.id}
  }}};
  assert.equal((await sendEvent(env,paid)).status,200);
  assert.equal((await env.DB.prepare('SELECT status FROM hosting_checkout_intents WHERE id=?').bind(intent.id).first()).status,'completed');
  assert.equal((await env.DB.prepare('SELECT stripe_subscription_id FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_intent_1').first()).stripe_subscription_id,'sub_intent_1');

  const forgedSession = {...paid,id:'evt_intent_wrong',data:{object:{...paid.data.object,id:'cs_wrong'}}};
  assert.equal((await sendEvent(env,forgedSession)).status,200);
  assert.equal((await env.DB.prepare('SELECT stripe_subscription_id FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_intent_1').first()).stripe_subscription_id,'sub_intent_1');
});


test('an expired hosting checkout releases a reservation even if Stripe webhook beats session persistence', async () => {
  const env = envForTest();
  const stamp = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO leads (id,business_name,contact_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('lead_expiry_1','Expiry Bakery','Buyer','expiry@example.com','website','checkout','{}',stamp,stamp),
    env.DB.prepare('INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?)').bind('proj_expiry_1','lead_expiry_1','website','Expiry Bakery',stamp,stamp),
    env.DB.prepare("INSERT INTO hosted_sites (id,project_id,slug,status,plan_code,created_at,updated_at,manage_token_hash) VALUES (?,?,?,'active','free',?,?,?)").bind('site_expiry_1','proj_expiry_1','expiry-bakery',stamp,stamp,'e'.repeat(64)),
    env.DB.prepare("INSERT INTO hosting_checkout_intents (id,hosted_site_id,plan_code,status,expires_at,created_at,updated_at) VALUES (?,?,?,'pending',?,?,?)").bind('intent_expiry_1','site_expiry_1','starter',new Date(Date.now()+86400000).toISOString(),stamp,stamp),
  ]);
  const expired = {id:'evt_expiry_1',object:'event',type:'checkout.session.expired',livemode:true,data:{object:{
    id:'cs_expiry_1',object:'checkout.session',metadata:{hosting_site_id:'site_expiry_1',hosting_checkout_intent_id:'intent_expiry_1'}
  }}};
  assert.equal((await sendEvent(env,expired)).status,200);
  const intent = await env.DB.prepare('SELECT status,stripe_session_id FROM hosting_checkout_intents WHERE id=?').bind('intent_expiry_1').first();
  assert.equal(intent.status,'failed');
  assert.equal(intent.stripe_session_id,'cs_expiry_1');
});


test('subscription webhooks cannot attach an unreserved subscription or change its customer/site identity', async () => {
  const env = envForTest();
  const stamp = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO leads (id,business_name,contact_name,email,service_type,source,intake,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind('lead_identity_1','Identity Bakery','Buyer','identity@example.com','website','checkout','{}',stamp,stamp),
    env.DB.prepare('INSERT INTO projects (id,lead_id,type,title,created_at,updated_at) VALUES (?,?,?,?,?,?)').bind('proj_identity_1','lead_identity_1','website','Identity Bakery',stamp,stamp),
    env.DB.prepare("INSERT INTO hosted_sites (id,project_id,slug,status,plan_code,created_at,updated_at,manage_token_hash) VALUES (?,?,?,'active','starter',?,?,?)").bind('site_identity_1','proj_identity_1','identity-bakery',stamp,stamp,'f'.repeat(64)),
  ]);

  const unreserved = {id:'evt_identity_unreserved',object:'event',type:'customer.subscription.created',livemode:true,data:{object:{
    id:'sub_unreserved_1',object:'subscription',customer:'cus_attacker_1',status:'active',
    metadata:{hosting_site_id:'site_identity_1',plan_code:'starter'}
  }}};
  assert.equal((await sendEvent(env,unreserved)).status,200);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM hosting_subscriptions').first()).n,0,
    'subscription without a matching checkout intent must not be attached');

  await env.DB.prepare("INSERT INTO hosting_checkout_intents (id,hosted_site_id,plan_code,status,expires_at,created_at,updated_at) VALUES (?,?,?,'created',?,?,?)")
    .bind('intent_identity_1','site_identity_1','starter',new Date(Date.now()+86400000).toISOString(),stamp,stamp).run();
  const valid = {id:'evt_identity_valid',object:'event',type:'customer.subscription.created',livemode:true,data:{object:{
    id:'sub_identity_1',object:'subscription',customer:'cus_real_1',status:'active',
    current_period_end:2000000000,cancel_at_period_end:true,
    metadata:{hosting_site_id:'site_identity_1',plan_code:'starter',hosting_checkout_intent_id:'intent_identity_1'}
  }}};
  assert.equal((await sendEvent(env,valid)).status,200);
  const subscriptionState = await env.DB.prepare('SELECT stripe_customer_id,status,current_period_end,cancel_at_period_end FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_identity_1').first();
  assert.equal(subscriptionState.stripe_customer_id,'cus_real_1');
  assert.equal(subscriptionState.status,'active','a scheduled end-of-period cancellation must keep service active until Stripe confirms cancellation');
  assert.equal(subscriptionState.current_period_end,new Date(2000000000*1000).toISOString());
  assert.equal(subscriptionState.cancel_at_period_end,1);

  const wrongCustomerInvoice = {id:'evt_identity_wrong_invoice',object:'event',type:'invoice.payment_failed',livemode:true,data:{object:{
    id:'in_wrong_customer',object:'invoice',subscription:'sub_identity_1',customer:'cus_attacker_1'
  }}};
  assert.equal((await sendEvent(env,wrongCustomerInvoice)).status,200);
  assert.equal((await env.DB.prepare('SELECT status,last_invoice_id FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_identity_1').first()).status,'active',
    'an invoice for a different Stripe customer cannot place this site into payment failure');

  const paidInvoice = {id:'evt_identity_paid_invoice',object:'event',type:'invoice.paid',livemode:true,data:{object:{
    id:'in_identity_paid',object:'invoice',subscription:'sub_identity_1',customer:'cus_real_1'
  }}};
  assert.equal((await sendEvent(env,paidInvoice)).status,200);
  const recovered = await env.DB.prepare('SELECT status,last_invoice_id,past_due_since,grace_until FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_identity_1').first();
  assert.equal(recovered.status,'active');
  assert.equal(recovered.last_invoice_id,'in_identity_paid');
  assert.equal(recovered.past_due_since,null);
  assert.equal(recovered.grace_until,null);

  const swapped = {...valid,id:'evt_identity_swapped',type:'customer.subscription.updated',data:{object:{
    ...valid.data.object,customer:'cus_other_1',metadata:{...valid.data.object.metadata,hosting_site_id:'site_identity_1'}
  }}};
  assert.equal((await sendEvent(env,swapped)).status,200);
  assert.equal((await env.DB.prepare('SELECT stripe_customer_id FROM hosting_subscriptions WHERE hosted_site_id=?').bind('site_identity_1').first()).stripe_customer_id,'cus_real_1',
    'an existing subscription must remain bound to its original Stripe customer');
});
