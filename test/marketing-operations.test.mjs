import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../apps/api/src/index.js';
import { createD1 } from '../scripts/d1-shim.mjs';
import { STEPS } from '../apps/api/src/agents.js';
import { processDueMarketing, createWeeklyMarketingReport, marketingOverview, buildPromoSvg, decryptMarketingToken, encryptMarketingToken } from '../apps/api/src/marketing.js';

const makeEnv = () => ({ DB: createD1().migrate(), SETUP_TOKEN: 'marketing-test-setup-token', AUTH_PEPPER: 'marketing-test-pepper', AI_DAILY_LIMIT: '0', EXTERNAL_AI_ENABLED: '0' });
async function request(env, method, path, body, cookie) {
  const response = await worker.fetch(new Request(`https://api.example${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json', origin: 'https://api.example' } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  return { status: response.status, headers: response.headers, data: response.status === 204 ? null : await response.json() };
}
async function ownerApi(env) {
  const setup = await request(env, 'POST', '/api/auth/setup', { setupToken: env.SETUP_TOKEN, email: 'owner@example.com', password: 'secure marketing test password' });
  assert.equal(setup.status, 200, setup.data.error);
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  return async (method, path, body, status = 200) => {
    const result = await request(env, method, path, body, cookie);
    assert.equal(result.status, status, `${method} ${path}: ${result.data?.error}`);
    return result.data;
  };
}

test('marketing API is owner-only and exposes no platform as connected by default', async () => {
  const env = makeEnv();
  assert.equal((await request(env, 'GET', '/api/marketing/overview')).status, 401);
  const overview = await marketingOverview(env);
  assert.ok(overview.platforms.length >= 10);
  assert.ok(overview.platforms.every((platform) => platform.status === 'not_connected' && !platform.canPublishAutomatically));
  assert.equal(overview.metrics.spend_pence, 0);
});

test('campaign activation is organic only and any paid budget is rejected', async () => {
  const env = makeEnv(), api = await ownerApi(env);
  const created = await api('POST', '/api/marketing/campaigns', { name: 'Website launch', objective: 'Introduce our website service', channel: 'linkedin' });
  assert.equal((await api('POST', `/api/marketing/campaigns/${created.id}/status`, { status: 'active' })).ok, true);
  await api('POST', '/api/marketing/campaigns', { name: 'Paid promotion', objective: 'Boost reach', channel: 'google_ads', budget: 100 }, 403);
  const ads = await api('POST', '/api/marketing/campaigns', { name: 'Google Ads draft only', objective: 'Prepare but do not run', channel: 'google_ads' });
  await api('POST', `/api/marketing/campaigns/${ads.id}/status`, { status: 'active' }, 403);
  const row = await env.DB.prepare('SELECT status FROM marketing_campaigns WHERE id=?').bind(created.id).first();
  assert.equal(row.status, 'active');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM marketing_campaigns').first()).n, 2);
});

test('owner-approved posts become manual tasks when due, are idempotent and can be recorded as published', async () => {
  const env = makeEnv(), api = await ownerApi(env);
  await api('POST', '/api/cycle/marketing', {});
  const post = (await api('GET', '/api/list/marketing')).rows[0];
  assert.equal(post.status, 'draft');
  const approval = (await api('GET', '/api/list/approvals')).rows.find((item) => item.type === 'publish_content' && item.status === 'pending');
  assert.ok(approval);
  await api('POST', `/api/approvals/${approval.id}`, { approve: true });
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const scheduled = await api('POST', `/api/marketing/${post.id}/schedule`, { scheduledAt: future, provider: 'linkedin' });
  assert.equal(scheduled.status, 'scheduled');
  const duplicate = await api('POST', `/api/marketing/${post.id}/schedule`, { scheduledAt: future, provider: 'linkedin' });
  assert.equal(duplicate.id, scheduled.id, 'rescheduling the same post does not create a duplicate job');
  await env.DB.prepare('UPDATE marketing_publications SET scheduled_at=? WHERE id=?').bind(new Date(Date.now() - 1000).toISOString(), scheduled.id).run();
  await env.DB.prepare("UPDATE settings SET value='1' WHERE key='emergency_stop'").run();
  assert.equal(await processDueMarketing(env, 'test'), 0);
  await env.DB.prepare("UPDATE settings SET value='0' WHERE key='emergency_stop'").run();
  assert.equal(await processDueMarketing(env, 'test'), 1);
  assert.equal(await processDueMarketing(env, 'test'), 0);
  const overview = await marketingOverview(env);
  assert.equal(overview.publications[0].status, 'manual_required');
  await api('POST', `/api/marketing/${post.id}/posted`, { url: 'https://www.linkedin.com/feed/update/urn:li:activity:test' });
  const updated = await env.DB.prepare('SELECT status,published_url FROM marketing_content WHERE id=?').bind(post.id).first();
  assert.equal(updated.status, 'posted');
  assert.equal(updated.published_url, 'https://www.linkedin.com/feed/update/urn:li:activity:test');
  assert.equal((await env.DB.prepare('SELECT status FROM marketing_publications WHERE id=?').bind(scheduled.id).first()).status, 'published');
});

test('metrics reject spending, validate counts and weekly reports are idempotent', async () => {
  const env = makeEnv(), api = await ownerApi(env);
  await api('POST', '/api/marketing/metrics', { provider: 'linkedin', date: new Date().toISOString().slice(0, 10), impressions: 100, clicks: 5, leads: 2, conversions: 1, spendPence: 1 }, 403);
  await api('POST', '/api/marketing/metrics', { provider: 'linkedin', date: new Date().toISOString().slice(0, 10), impressions: 100, clicks: 5, leads: 2, conversions: 1, spendPence: 0 });
  await api('POST', '/api/marketing/metrics', { provider: 'linkedin', date: new Date().toISOString().slice(0, 10), impressions: 2, clicks: 3, leads: 0, conversions: 0, spendPence: 0 }, 400);
  const reportA = await createWeeklyMarketingReport(env);
  const reportB = await createWeeklyMarketingReport(env);
  assert.equal(reportA.id, reportB.id);
  assert.equal(reportB.created, false);
  const overview = await marketingOverview(env);
  assert.equal(overview.metrics.spend_pence, 0);
  assert.equal(overview.metrics.impressions, 100);
  assert.equal(overview.reports.length, 1);
  assert.equal((await STEPS.marketing[1](env)).startsWith('Drafted'), true);
});

test('creative output is branded safe SVG and Google OAuth stores refresh tokens only as authenticated ciphertext', async () => {
  const svg = buildPromoSvg('<script>alert(1)</script>', 'Offer & details');
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /foxdigital\.pages\.dev/);

  const env = makeEnv(), api = await ownerApi(env);
  await api('POST', '/api/marketing/connections/google/start', { purpose: 'read_only' }, 503);
  env.GOOGLE_OAUTH_CLIENT_ID = 'client-id.apps.googleusercontent.com';
  env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
  env.MARKETING_TOKEN_KEY = 'test-only-marketing-token-encryption-key';
  const start = await api('POST', '/api/marketing/connections/google/start', { purpose: 'read_only' });
  const authUrl = new URL(start.authorizationUrl);
  const state = authUrl.searchParams.get('state');
  assert.equal(authUrl.origin, 'https://accounts.google.com');
  assert.ok(authUrl.searchParams.get('scope').includes('webmasters.readonly'));
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      if (String(url) === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'one-use-access-token', refresh_token: 'long-lived-refresh-token', scope: authUrl.searchParams.get('scope') }), { status: 200 });
      if (String(url) === 'https://openidconnect.googleapis.com/v1/userinfo') {
        assert.equal(init.headers.Authorization, 'Bearer one-use-access-token');
        return new Response(JSON.stringify({ email: 'marketing@example.com' }), { status: 200 });
      }
      throw new Error(`Unexpected outbound request ${url}`);
    };
    const callback = await worker.fetch(new Request(`https://api.example/api/marketing/connections/google/callback?code=one-time-code&state=${state}`), env);
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), 'https://foxdigital.pages.dev/app/#marketing');
    const saved = await env.DB.prepare("SELECT * FROM marketing_credentials WHERE provider='google'").first();
    assert.ok(saved);
    assert.equal(JSON.stringify(saved).includes('long-lived-refresh-token'), false);
    assert.equal(await decryptMarketingToken(env, saved.refresh_token_ciphertext, saved.refresh_token_iv), 'long-lived-refresh-token');
    const connections = await env.DB.prepare("SELECT provider,status FROM marketing_connections WHERE provider IN ('google_search_console','google_analytics') ORDER BY provider").all();
    assert.deepEqual(connections.results.map((row) => row.status), ['needs_review', 'needs_review']);
    const replay = await worker.fetch(new Request(`https://api.example/api/marketing/connections/google/callback?code=again&state=${state}`), env);
    assert.equal(replay.status, 400, 'OAuth state is single-use');
  } finally { globalThis.fetch = oldFetch; }
});

test('Google Search Console and Analytics use refreshed owner tokens for bounded read-only reports', async () => {
  const env = makeEnv(), api = await ownerApi(env);
  assert.equal((await request(env, 'POST', '/api/marketing/google/search-console', {})).status, 401, 'Search Console sync is owner-only');
  env.GOOGLE_OAUTH_CLIENT_ID = 'client-id.apps.googleusercontent.com';
  env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
  env.MARKETING_TOKEN_KEY = 'test-only-marketing-token-encryption-key';
  const encrypted = await encryptMarketingToken(env, 'refresh-token-private');
  const scopes = ['https://www.googleapis.com/auth/webmasters.readonly', 'https://www.googleapis.com/auth/analytics.readonly'];
  await env.DB.prepare(`INSERT INTO marketing_credentials(provider,refresh_token_ciphertext,refresh_token_iv,account_label,scopes,created_at,updated_at)
    VALUES('google',?,?,?,?,?,?)`).bind(encrypted.ciphertext, encrypted.iv, 'owner@example.com', JSON.stringify(scopes), new Date().toISOString(), new Date().toISOString()).run();
  const oldFetch = globalThis.fetch;
  const requests = [];
  try {
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url); requests.push({ target, init });
      if (target === 'https://oauth2.googleapis.com/token') {
        assert.equal(new URLSearchParams(init.body).get('refresh_token'), 'refresh-token-private');
        return new Response(JSON.stringify({ access_token: 'temporary-access-token' }), { status: 200 });
      }
      assert.equal(init.headers.Authorization, 'Bearer temporary-access-token');
      if (target === 'https://www.googleapis.com/webmasters/v3/sites') return new Response(JSON.stringify({ siteEntry: [{ siteUrl: 'https://foxdigital.pages.dev/', permissionLevel: 'siteOwner' }] }));
      if (target.includes('/searchAnalytics/query')) return new Response(JSON.stringify({ rows: [{ keys: ['fox digital'], clicks: 4, impressions: 20, ctr: 0.2, position: 2.5 }] }));
      if (target.startsWith('https://analyticsadmin.googleapis.com/v1beta/accountSummaries')) return new Response(JSON.stringify({ accountSummaries: [{ propertySummaries: [{ property: 'properties/123456', displayName: 'Fox Digital' }] }] }));
      if (target === 'https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport') return new Response(JSON.stringify({ rows: [{ dimensionValues: [{ value: '20261214' }], metricValues: [{ value: '12' }, { value: '9' }, { value: '1' }] }] }));
      throw new Error(`Unexpected request ${target}`);
    };
    const search = await api('POST', '/api/marketing/google/search-console', {});
    assert.equal(search.properties[0].rows[0].query, 'fox digital');
    const analytics = await api('POST', '/api/marketing/google/analytics', {});
    assert.equal(analytics.properties[0].rows[0].sessions, 12);
    const statuses = await env.DB.prepare("SELECT status FROM marketing_connections WHERE provider IN ('google_search_console','google_analytics') ORDER BY provider").all();
    assert.deepEqual(statuses.results.map((row) => row.status), ['connected', 'connected']);
    assert.equal(requests.filter((r) => r.target.includes('runReport')).length, 1);
    const saved = await env.DB.prepare("SELECT * FROM marketing_credentials WHERE provider='google'").first();
    assert.equal(JSON.stringify(saved).includes('temporary-access-token'), false);
  } finally { globalThis.fetch = oldFetch; }
});
