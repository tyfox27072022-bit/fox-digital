import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';

const makeEnv = () => ({
  DB: createD1().migrate(),
  SETUP_TOKEN: 'test-only-setup-token-strong',
  AUTH_PEPPER: 'test-only-auth-pepper',
  PBKDF2_ITERATIONS: '10000',
});

const post = (path, body, { origin = 'https://fox.example', cookie } = {}) => {
  const headers = { 'content-type': 'application/json', origin };
  if (cookie) headers.cookie = cookie;
  return new Request('https://fox.example' + path, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
};

const cookieFrom = (response) => {
  const value = response.headers.get('set-cookie');
  assert.ok(value, 'auth response sets a session cookie');
  assert.match(value, /^__Host-fox_session=[a-f0-9]{64};/);
  assert.match(value, /HttpOnly/);
  assert.match(value, /Secure/);
  assert.match(value, /SameSite=Strict/);
  return value.split(';', 1)[0];
};

test('owner setup rejects cross-origin requests and creates only one owner', async () => {
  const env = makeEnv();
  const crossOrigin = await worker.fetch(post('/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'a-long-test-password',
  }, { origin: 'https://attacker.example' }), env);
  assert.equal(crossOrigin.status, 403);

  const first = await worker.fetch(post('/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'a-long-test-password',
  }), env);
  assert.equal(first.status, 200);
  const cookie = cookieFrom(first);

  const second = await worker.fetch(post('/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: 'other@example.com', password: 'another-long-password',
  }), env);
  assert.equal(second.status, 409);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first().then((r) => r.total), 1);

  const overview = await worker.fetch(new Request('https://fox.example/api/overview', {
    headers: { cookie },
  }), env);
  assert.equal(overview.status, 200, 'the newly created owner session can access protected routes');
});

test('owner password change revokes every existing session', async () => {
  const env = makeEnv();
  const setup = await worker.fetch(post('/api/auth/setup', {
    setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'a-long-test-password',
  }), env);
  assert.equal(setup.status, 200);
  const oldCookie = cookieFrom(setup);

  const changed = await worker.fetch(post('/api/auth/password', {
    current: 'a-long-test-password', next: 'a-different-long-password',
  }, { cookie: oldCookie }), env);
  assert.equal(changed.status, 200);
  assert.match(changed.headers.get('set-cookie'), /Max-Age=0/);

  const stale = await worker.fetch(new Request('https://fox.example/api/overview', {
    headers: { cookie: oldCookie },
  }), env);
  assert.equal(stale.status, 401, 'password change invalidates the old session');

  const login = await worker.fetch(post('/api/auth/login', {
    email: 'owner@example.com', password: 'a-different-long-password',
  }), env);
  assert.equal(login.status, 200);
  const newCookie = cookieFrom(login);
  const accepted = await worker.fetch(new Request('https://fox.example/api/overview', {
    headers: { cookie: newCookie },
  }), env);
  assert.equal(accepted.status, 200);
});

test('auth rejects cross-site fetch metadata on setup, login and cookie-authenticated writes', async () => {
  const env = makeEnv();
  const setupRequest = new Request('https://fox.example/api/auth/setup', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://fox.example',
      'sec-fetch-site': 'cross-site',
    },
    body: JSON.stringify({
      setupToken: env.SETUP_TOKEN,
      email: 'owner@example.com',
      password: 'a-long-test-password',
    }),
  });
  assert.equal((await worker.fetch(setupRequest, env)).status, 403);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first().then((r) => r.total), 0);

  const setup = await worker.fetch(post('/api/auth/setup', {
    setupToken: env.SETUP_TOKEN,
    email: 'owner@example.com',
    password: 'a-long-test-password',
  }), env);
  assert.equal(setup.status, 200);
  const cookie = cookieFrom(setup);

  const loginRequest = new Request('https://fox.example/api/auth/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://fox.example',
      'sec-fetch-site': 'cross-site',
    },
    body: JSON.stringify({ email: 'owner@example.com', password: 'a-long-test-password' }),
  });
  assert.equal((await worker.fetch(loginRequest, env)).status, 403);

  const passwordRequest = new Request('https://fox.example/api/auth/password', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://fox.example',
      'sec-fetch-site': 'cross-site',
      cookie,
    },
    body: JSON.stringify({ current: 'a-long-test-password', next: 'a-different-long-password' }),
  });
  assert.equal((await worker.fetch(passwordRequest, env)).status, 403);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS total FROM sessions').first().then((r) => r.total), 1);
});

test('setup and login rate limits fail closed without creating extra sessions', async () => {
  const env = makeEnv();

  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await worker.fetch(post('/api/auth/setup', {
      setupToken: 'incorrect-setup-token',
      email: 'owner@example.com',
      password: 'a-long-test-password',
    }), env);
    assert.equal(response.status, 403, `setup attempt ${attempt + 1} should reject the wrong token`);
  }
  const blockedSetup = await worker.fetch(post('/api/auth/setup', {
    setupToken: env.SETUP_TOKEN,
    email: 'owner@example.com',
    password: 'a-long-test-password',
  }), env);
  assert.equal(blockedSetup.status, 429);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first().then((r) => r.total), 0);

  // Create an owner in a fresh environment, then exceed the per-IP login limit
  // while varying the email to exercise the shared IP bucket.
  const loginEnv = makeEnv();
  const setup = await worker.fetch(post('/api/auth/setup', {
    setupToken: loginEnv.SETUP_TOKEN,
    email: 'owner@example.com',
    password: 'a-long-test-password',
  }), loginEnv);
  assert.equal(setup.status, 200);

  // The successful setup above consumed one request in the shared IP bucket,
  // so nine further failures bring the bucket to its ten-request threshold.
  for (let attempt = 0; attempt < 9; attempt++) {
    const response = await worker.fetch(post('/api/auth/login', {
      email: `unknown${attempt}@example.com`,
      password: 'incorrect-password',
    }), loginEnv);
    assert.equal(response.status, 401);
  }
  const blockedLogin = await worker.fetch(post('/api/auth/login', {
    email: 'owner@example.com',
    password: 'a-long-test-password',
  }), loginEnv);
  assert.equal(blockedLogin.status, 429);
  assert.equal(await loginEnv.DB.prepare('SELECT COUNT(*) AS total FROM sessions').first().then((r) => r.total), 1);
});
