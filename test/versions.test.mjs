import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { buildWebsite, qaCheck } from '../apps/api/src/builders.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { onRequest } from '../functions/api/[[path]].js';

const lead = (over = {}) => ({ business_name: 'Test Co', email: 'a@example.com', service_type: 'business_site', intake: { pages: 'Services, Services, Contact, Index' }, ...over });

test('multi-page websites have unique pages, working links and pass QA', () => {
  const files = buildWebsite(lead());
  const pages = files.filter((f) => f.path.endsWith('.html')).map((f) => f.path);
  assert.deepEqual(pages, ['index.html', 'services.html', 'services-2.html', 'index-2.html', 'contact.html']);
  assert.deepEqual(qaCheck('website', files).errors, []);
  const broken = files.filter((f) => f.path !== 'services.html');
  assert.match(qaCheck('website', broken).errors.join(), /Broken page link services\.html/);
  assert.equal(buildWebsite(lead({ service_type: 'landing' })).filter((f) => f.path.endsWith('.html')).length, 1);
});

test('edits and rebuilds can be undone', async () => {
  const env = { DB: createD1().migrate(), SETUP_TOKEN: 'test-setup-token-123', AUTH_PEPPER: 'pepper' };
  let cookie;
  const api = async (method, path, body, expected = 200) => {
    const res = await worker.fetch(new Request('https://api.example' + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }) }, body: body && JSON.stringify(body) }), env);
    const data = await res.json();
    assert.equal(res.status, expected, `${path}: ${JSON.stringify(data)}`);
    cookie ||= res.headers.get('set-cookie')?.split(';')[0];
    return data;
  };
  await api('POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'correct horse battery' });
  const { id: leadId } = await api('POST', '/api/leads', { businessName: 'Undo Co', serviceType: 'website', pages: 'About' });
  await api('POST', `/api/leads/${leadId}/project`, {});
  const [{ id }] = (await api('GET', '/api/list/projects')).rows;
  await api('POST', `/api/projects/${id}/build`, {});
  const file = async () => (await api('GET', `/api/projects/${id}`)).files.find((f) => f.path === 'about.html').content;
  const original = await file();
  await api('POST', `/api/projects/${id}/file`, { path: 'about.html', content: 'my edit' });
  await api('POST', `/api/projects/${id}/build`, { confirmOverwrite: true });
  const { versions } = await api('GET', `/api/projects/${id}`);
  assert.deepEqual(versions.map((v) => v.reason), ['Before rebuild', 'Before editing about.html']);
  await api('POST', `/api/projects/${id}/restore`, { versionId: versions[0].id }, 400);
  await api('POST', `/api/projects/${id}/restore`, { versionId: versions[0].id, confirm: true });
  assert.equal(await file(), 'my edit');
  await api('POST', `/api/projects/${id}/restore`, { versionId: versions[1].id, confirm: true });
  assert.equal(await file(), original);
  for (let n = 0; n < 12; n++) await api('POST', `/api/projects/${id}/file`, { path: 'about.html', content: `edit ${n}` });
  assert.equal((await api('GET', `/api/projects/${id}`)).versions.length, 10);
});

test('file edits, restores and payment-link changes cannot bypass an active project lease', async () => {
  const env = { DB: createD1().migrate(), SETUP_TOKEN: 'test-setup-token-123', AUTH_PEPPER: 'pepper' };
  let cookie;
  const api = async (method, path, body, expected = 200) => {
    const res = await worker.fetch(new Request('https://api.example' + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }) }, body: body && JSON.stringify(body) }), env);
    const data = await res.json();
    assert.equal(res.status, expected, `${path}: ${JSON.stringify(data)}`);
    cookie ||= res.headers.get('set-cookie')?.split(';')[0];
    return data;
  };
  await api('POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'correct horse battery' });
  const { id: leadId } = await api('POST', '/api/leads', { businessName: 'Lease Co', serviceType: 'website', pages: 'About' });
  await api('POST', `/api/leads/${leadId}/project`, {});
  const [{ id }] = (await api('GET', '/api/list/projects')).rows;
  await api('POST', `/api/projects/${id}/build`, {});
  const before = await api('GET', `/api/projects/${id}`);
  await api('POST', `/api/projects/${id}/file`, { path: 'about.html', content: 'existing safe edit' });
  const edited = await api('GET', `/api/projects/${id}`);
  const versionId = edited.versions[0]?.id;
  assert.ok(versionId, 'the safe edit should create a restorable version');
  await env.DB.prepare("UPDATE projects SET build_claim_token='other-operation',build_locked_at='2099-01-01T00:00:00.000Z' WHERE id=?").bind(id).run();

  await api('POST', `/api/projects/${id}/file`, { path: 'about.html', content: 'should not be written' }, 409);
  await api('POST', `/api/projects/${id}/restore`, { versionId, confirm: true }, 409);
  await api('POST', `/api/projects/${id}/payment-link`, { url: 'https://buy.stripe.com/test123', confirm: true }, 409);

  const after = await api('GET', `/api/projects/${id}`);
  assert.deepEqual(after.files, edited.files);
  assert.equal(after.project.build_claim_token, 'other-operation');
});

test('client payment links can be added and removed under the project lease', async () => {
  const env = { DB: createD1().migrate(), SETUP_TOKEN: 'test-setup-token-123', AUTH_PEPPER: 'pepper' };
  let cookie;
  const api = async (method, path, body, expected = 200) => {
    const res = await worker.fetch(new Request('https://api.example' + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }) }, body: body && JSON.stringify(body) }), env);
    const data = await res.json();
    assert.equal(res.status, expected, `${path}: ${JSON.stringify(data)}`);
    cookie ||= res.headers.get('set-cookie')?.split(';')[0];
    return data;
  };
  await api('POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'correct horse battery' });
  const { id: leadId } = await api('POST', '/api/leads', { businessName: 'Payments Co', serviceType: 'website', pages: 'About' });
  await api('POST', `/api/leads/${leadId}/project`, {});
  const [{ id }] = (await api('GET', '/api/list/projects')).rows;
  await api('POST', `/api/projects/${id}/build`, {});
  await api('POST', `/api/projects/${id}/payment-link`, { url: 'https://buy.stripe.com/test_12345', confirm: true });
  let project = await api('GET', `/api/projects/${id}`);
  assert.match(project.files.find((file) => file.path === 'index.html').content, /https:\/\/buy\.stripe\.com\/test_12345/);
  await api('POST', `/api/projects/${id}/payment-link`, { url: '' });
  project = await api('GET', `/api/projects/${id}`);
  assert.doesNotMatch(project.files.find((file) => file.path === 'index.html').content, /<!-- pay:start -->/);
});

test('preview deployments cannot reach the live API', async () => {
  const res = await onRequest({ request: new Request('https://abc123.foxdigital.pages.dev/api/health') });
  assert.equal(res.status, 503);
});
