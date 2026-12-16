import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { build, qaCheck } from '../apps/api/src/builders.js';
import { domainRecord, verifyDomain } from '../apps/api/src/domains.js';
import { createD1 } from '../scripts/d1-shim.mjs';

async function setup() {
  const env = { DB: createD1().migrate(), SETUP_TOKEN: 'test-setup-token-123', AUTH_PEPPER: 'test-auth-pepper-at-least-32-characters-long' };
  const send = (method, path, body, headers = {}) => worker.fetch(new Request('https://fox.example' + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) }), env);
  const res = await send('POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'correct horse battery' });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const owner = async (method, path, body, expected = 200) => { const r = await send(method, path, body, { cookie }); const data = await r.json(); assert.equal(r.status, expected, `${path}: ${JSON.stringify(data)}`); return data; };
  const enquire = async (businessName, email) => (await (await send('POST', '/api/public/intake', { businessName, email, serviceType: 'website', goals: 'Show what we do to local people', privacyAccepted: true })).json()).token;
  return { env, send, owner, enquire, cookie };
}

test('support requests, data export and planning stay with the right customer', async () => {
  const { send, owner, enquire, cookie } = await setup();
  const alice = await enquire('Alice Co', 'alice@example.com');
  await enquire('Bob Co', 'bob@example.com');
  assert.equal((await send('POST', '/api/public/support', { token: 'wrong', message: 'hi' })).status, 404);
  assert.equal((await send('POST', '/api/public/support', { token: alice, message: "'; DROP TABLE leads; --" })).status, 200);
  const [request] = (await owner('GET', '/api/list/support')).rows;
  assert.equal(request.business_name, 'Alice Co');
  const data = await owner('GET', `/api/leads/${request.lead_id}/export`);
  assert.equal(data.support.length, 1);
  assert.ok(!JSON.stringify(data).includes('bob@example.com'));
  assert.ok(!('status_token_hash' in data.lead));
  assert.equal((await send('GET', `/api/leads/${request.lead_id}/export`)).status, 401);
  assert.equal((await send('POST', `/api/support/${request.id}/close`, {}, { cookie, origin: 'https://evil.example' })).status, 403, 'cross-site request refused');
  await owner('POST', `/api/support/${request.id}/close`, {});
  await owner('POST', `/api/support/${request.id}/close`, {}, 409);

  await owner('POST', `/api/leads/${request.lead_id}/project`, {});
  const [project] = (await owner('GET', '/api/list/projects')).rows;
  await owner('POST', `/api/projects/${project.id}/plan`, { dueDate: 'soon' }, 400);
  await owner('POST', `/api/projects/${project.id}/plan`, { priority: 'high', dueDate: '2027-01-31', nextAction: 'Ask for photos' });
  assert.equal((await owner('GET', `/api/projects/${project.id}`)).project.priority, 'high');

  await owner('POST', `/api/projects/${project.id}/build`, {});
  const pay = (url, confirm, expected) => owner('POST', `/api/projects/${project.id}/payment-link`, { url, confirm }, expected);
  await pay('https://evil.example/pay', true, 400);
  await pay('https://buy.stripe.com/abc123"><script>', true, 400);
  await pay('https://buy.stripe.com/abc123', false, 400);
  await pay('https://buy.stripe.com/abc123', true, 200);
  await pay('https://buy.stripe.com/xyz789', true, 200);
  const index = async () => (await owner('GET', `/api/projects/${project.id}`)).files.find((f) => f.path === 'index.html').content;
  assert.equal((await index()).match(/Pay now/g).length, 1);
  assert.match(await index(), /xyz789/);
  await pay('', false, 200);
  assert.ok(!(await index()).includes('Pay now'));
});

test('orders without an automation get their own delivery pack, not a script', () => {
  const lead = { business_name: 'Pack Co', intake: { requirements: { branding_pack: { styles: 'plain' }, social_media_pack: {} } } };
  const files = build('automation', lead);
  assert.deepEqual(files.map((f) => f.path).sort(), ['client-brief.md', 'delivery-branding-pack.md', 'delivery-social-media-pack.md']);
  assert.equal(qaCheck('automation', files).passed, true);
  const mixed = build('automation', { business_name: 'Mix Co', intake: { requirements: { automation: {}, seo: {} } } });
  assert.ok(mixed.some((f) => f.path === 'Code.gs') && mixed.some((f) => f.path === 'delivery-seo.md'));
});

test('a custom domain is only accepted with the matching TXT record', async () => {
  const env = { AUTH_PEPPER: 'test-auth-pepper-at-least-32-characters-long' };
  const record = await domainRecord(env, 'site-1', 'www.example.com');
  const dns = (data) => async () => Response.json({ Answer: data ? [{ data: `"${data}"` }] : [] });
  await assert.rejects(verifyDomain({ ...env, DNS_FETCH: dns(null) }, 'site-1', 'www.example.com'), { status: 409 });
  await assert.rejects(verifyDomain({ ...env, DNS_FETCH: dns((await domainRecord(env, 'site-2', 'www.example.com')).value) }, 'site-1', 'www.example.com'), { status: 409 });
  await assert.rejects(verifyDomain({ ...env, DNS_FETCH: async () => { throw new Error('down'); } }, 'site-1', 'www.example.com'), { status: 502 });
  await verifyDomain({ ...env, DNS_FETCH: dns(record.value) }, 'site-1', 'www.example.com');
});
