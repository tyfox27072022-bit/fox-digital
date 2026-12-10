import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest as apiProxy } from '../functions/api/[[path]].js';
import { onRequest as hostedProxy } from '../functions/hosted/[[path]].js';

const SITE = 'https://foxdigital.pages.dev';

async function withFetch(mock, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

test('hosted customer website paths are forwarded to the existing Worker', async () => {
  let forwarded;
  const response = await withFetch(async (request) => {
    forwarded = request;
    return new Response('customer website', { status: 200 });
  }, () => hostedProxy({ request: new Request(SITE + '/hosted/example-shop/about/index.html?from=pages') }));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'customer website');
  assert.equal(forwarded.url, 'https://fox-digital.quinnlanfox20.workers.dev/hosted/example-shop/about/index.html?from=pages');
  assert.equal(forwarded.headers.get('x-fox-digital-public-origin'), SITE);
});

test('API proxy still uses the production service binding when configured', async () => {
  let forwarded;
  const API = { fetch: async (request) => { forwarded = request; return Response.json({ ok: true }); } };
  const response = await apiProxy({ request: new Request(SITE + '/api/health'), env: { API } });
  assert.equal(response.status, 200);
  assert.equal(new URL(forwarded.url).pathname, '/api/health');
});

test('unrelated paths are not forwarded through the hosted Pages Function', async () => {
  let called = false;
  const response = await withFetch(async () => { called = true; return new Response('unexpected'); },
    () => hostedProxy({ request: new Request(SITE + '/private/internal') }));
  assert.equal(response.status, 404);
  assert.equal(called, false);
});

test('hosted customer paths remain disabled on Pages preview hostnames', async () => {
  let called = false;
  const response = await withFetch(async () => { called = true; return new Response('unexpected'); },
    () => hostedProxy({ request: new Request('https://preview.pages.dev/hosted/example-shop/') }));
  assert.equal(response.status, 503);
  assert.equal(called, false);
});

test('hosted proxy rejects non-read methods without forwarding a body', async () => {
  let called = false;
  const response = await withFetch(async () => {
    called = true;
    return new Response('unexpected');
  }, () => hostedProxy({
    request: new Request(SITE + '/hosted/example-shop/', { method: 'POST', body: 'not allowed' }),
  }));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
  assert.equal(called, false);
});
