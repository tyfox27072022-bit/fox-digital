// Runs the real Pages proxy against the real Worker, the path used by https://foxdigital.pages.dev.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { onRequest } from '../functions/api/[[path]].js';
import { createD1 } from '../scripts/d1-shim.mjs';

const SITE = 'https://foxdigital.pages.dev';
const OWNER = { email: 'owner@example.com', password: 'correct horse battery staple' };
const SETUP_TOKEN = 'test-setup-token-123456';
const makeEnv = () => ({ DB: createD1().migrate(), SETUP_TOKEN, PBKDF2_ITERATIONS: '10000' });

function browserPost(path, body, { origin = SITE, headers = {} } = {}) {
  return new Request(SITE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
    body: JSON.stringify(body),
  });
}

// Without a service binding the proxy calls global fetch; route that to the Worker.
async function viaPublicFetch(env, request) {
  const original = globalThis.fetch;
  globalThis.fetch = (forwarded) => worker.fetch(forwarded, env, { waitUntil() {} });
  try { return await onRequest({ request, env: {} }); } finally { globalThis.fetch = original; }
}

test('owner can set up, sign in and use the emergency stop through the Pages address', async () => {
  const env = makeEnv();
  const setup = await viaPublicFetch(env, browserPost('/api/auth/setup', { ...OWNER, setupToken: SETUP_TOKEN }));
  assert.equal(setup.status, 200);

  const login = await viaPublicFetch(env, browserPost('/api/auth/login', OWNER));
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const stop = await viaPublicFetch(env, browserPost('/api/emergency-stop', { on: true }, { headers: { Cookie: cookie } }));
  assert.equal(stop.status, 200);
  assert.deepEqual(await stop.json(), { stopped: true });
});

test('other websites are still refused, through the proxy and directly', async () => {
  const env = makeEnv();
  const evil = 'https://evil.example';
  const proxied = await viaPublicFetch(env, browserPost('/api/auth/login', OWNER, { origin: evil }));
  assert.equal(proxied.status, 403);

  // A forged public-origin header must not make a foreign Origin acceptable.
  const direct = await worker.fetch(new Request('https://fox-digital.example.workers.dev/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: evil, 'X-Fox-Digital-Public-Origin': evil },
    body: JSON.stringify(OWNER),
  }), env, { waitUntil() {} });
  assert.equal(direct.status, 403);
});

test('proxy uses the API service binding when one is configured, keeping the visitor address', async () => {
  let seen;
  const API = { fetch: async (request) => { seen = request; return Response.json({ ok: true }); } };
  const request = new Request(`${SITE}/api/health?x=1`, { headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  const response = await onRequest({ request, env: { API } });
  assert.equal(response.status, 200);
  assert.equal(seen.headers.get('cf-connecting-ip'), '203.0.113.7');
  assert.equal(seen.headers.get('x-fox-digital-public-origin'), SITE);
  assert.equal(new URL(seen.url).pathname + new URL(seen.url).search, '/api/health?x=1');
});
