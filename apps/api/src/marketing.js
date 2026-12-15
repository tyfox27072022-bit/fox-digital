// Marketing operations stay organic and owner-gated. This module never sends a
// post unless a provider adapter is explicitly implemented and a connection is verified.
import { q, all, one, run, uid, now, auditStmt, fail, text, httpsUrl, randomToken, sha256, isStopped } from './lib.js';

const GOOGLE_REDIRECT = 'https://foxdigital.pages.dev/api/marketing/connections/google/callback';
const GOOGLE_READ_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/webmasters.readonly', 'https://www.googleapis.com/auth/analytics.readonly'];
const GOOGLE_BUSINESS_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/business.manage'];
const encoder = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
async function tokenKey(env) {
  if (!env.MARKETING_TOKEN_KEY || env.MARKETING_TOKEN_KEY.length < 32) fail(503, 'Marketing token encryption is not configured. Set MARKETING_TOKEN_KEY in Cloudflare Worker secrets.');
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(env.MARKETING_TOKEN_KEY));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptMarketingToken(env, value, iv = crypto.getRandomValues(new Uint8Array(12))) {
  const key = await tokenKey(env);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value));
  return { ciphertext: b64(ciphertext), iv: b64(iv) };
}
export async function decryptMarketingToken(env, ciphertext, iv) {
  const key = await tokenKey(env);
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ciphertext));
  return new TextDecoder().decode(clear);
}

function googleCredentialsReady(env) {
  return !!(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET && env.MARKETING_TOKEN_KEY && env.MARKETING_TOKEN_KEY.length >= 32);
}

export async function startGoogleOAuth(env, user, purpose) {
  if (!['read_only', 'business_profile'].includes(purpose)) fail(400, 'Unknown Google connection type');
  if (!googleCredentialsReady(env)) fail(503, 'Google connection is prepared but not configured. Add GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and MARKETING_TOKEN_KEY as Cloudflare Worker secrets.');
  const scopes = purpose === 'read_only' ? GOOGLE_READ_SCOPES : GOOGLE_BUSINESS_SCOPES;
  const state = randomToken(32), stamp = now(), expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await env.DB.batch([
    q(env, 'DELETE FROM marketing_oauth_states WHERE expires_at<=?', stamp),
    q(env, 'INSERT INTO marketing_oauth_states (state_hash,user_id,provider,purpose,scopes,expires_at,created_at) VALUES (?,?,?,?,?,?,?)', await sha256(state), user.id, 'google', purpose, JSON.stringify(scopes), expiresAt, stamp),
    auditStmt(env, user.email || 'owner', 'marketing.oauth.started', `Google ${purpose}`),
  ]);
  const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorize.search = new URLSearchParams({ client_id: env.GOOGLE_OAUTH_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT, response_type: 'code', scope: scopes.join(' '), access_type: 'offline', prompt: 'consent', state, include_granted_scopes: 'true' }).toString();
  return { authorizationUrl: authorize.href, expiresAt };
}

export async function completeGoogleOAuth(env, url) {
  const state = url.searchParams.get('state') || '';
  if (!/^[a-f0-9]{64}$/i.test(state)) fail(400, 'Invalid Google OAuth state');
  const hash = await sha256(state);
  const row = await one(env, 'SELECT * FROM marketing_oauth_states WHERE state_hash=? AND provider=? AND expires_at>? ', hash, 'google', now());
  if (!row) fail(400, 'Google OAuth state is invalid, expired or already used');
  const consumed = await run(env, 'DELETE FROM marketing_oauth_states WHERE state_hash=? AND expires_at>? ', hash, now());
  if (!consumed.meta.changes) fail(400, 'Google OAuth state has already been used');
  if (url.searchParams.has('error')) fail(400, 'Google authorization was cancelled or denied');
  const code = url.searchParams.get('code') || '';
  if (!code || !googleCredentialsReady(env)) fail(400, 'Google authorization is incomplete or connection credentials are not configured');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_OAUTH_CLIENT_ID, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET, redirect_uri: GOOGLE_REDIRECT, grant_type: 'authorization_code' }),
    signal: AbortSignal.timeout(12000),
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.refresh_token || !token.scope) fail(502, 'Google did not return a refresh token and granted scopes. Reconnect and grant the requested access.');
  const infoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(12000) });
  const info = await infoResponse.json().catch(() => ({}));
  if (!infoResponse.ok || !info.email) fail(502, 'Could not verify the Google account identity');
  const scopes = token.scope.split(' ').filter(Boolean);
  const requiredScopes = JSON.parse(row.scopes).filter((scope) => scope.startsWith('https://www.googleapis.com/auth/'));
  if (requiredScopes.some((scope) => !scopes.includes(scope))) fail(403, 'Google did not grant all requested API scopes. No connection was saved.');
  const encrypted = await encryptMarketingToken(env, token.refresh_token);
  const stamp = now();
  const readAccess = scopes.includes('https://www.googleapis.com/auth/webmasters.readonly') && scopes.includes('https://www.googleapis.com/auth/analytics.readonly');
  const businessAccess = scopes.includes('https://www.googleapis.com/auth/business.manage');
  await env.DB.batch([
    q(env, `INSERT INTO marketing_credentials (provider,refresh_token_ciphertext,refresh_token_iv,account_label,scopes,created_at,updated_at)
      VALUES ('google',?,?,?,?,?,?) ON CONFLICT(provider) DO UPDATE SET refresh_token_ciphertext=excluded.refresh_token_ciphertext,refresh_token_iv=excluded.refresh_token_iv,account_label=excluded.account_label,scopes=excluded.scopes,updated_at=excluded.updated_at`, encrypted.ciphertext, encrypted.iv, String(info.email).slice(0, 254), JSON.stringify(scopes), stamp, stamp),
    ...(readAccess ? ['google_search_console', 'google_analytics'].map((provider) => q(env, "UPDATE marketing_connections SET status='needs_review',account_label=?,scopes=?,last_checked_at=NULL,updated_at=? WHERE provider=?", String(info.email).slice(0, 254), JSON.stringify(scopes), stamp, provider)) : []),
    ...(businessAccess ? [q(env, "UPDATE marketing_connections SET status='needs_review',account_label=?,scopes=?,last_checked_at=NULL,updated_at=? WHERE provider='google_business'", String(info.email).slice(0, 254), JSON.stringify(scopes), stamp)] : []),
    auditStmt(env, row.user_id, 'marketing.oauth.completed', `Google ${row.purpose}; API access still requires a successful read-only verification`),
  ]);
  return Response.redirect('https://foxdigital.pages.dev/app/#marketing', 302);
}

export async function disconnectGoogle(env, actor) {
  const credential = await one(env, "SELECT * FROM marketing_credentials WHERE provider='google'");
  let revoked = false;
  if (credential && env.MARKETING_TOKEN_KEY) {
    try {
      const refreshToken = await decryptMarketingToken(env, credential.refresh_token_ciphertext, credential.refresh_token_iv);
      const response = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken }), signal: AbortSignal.timeout(12000) });
      revoked = response.ok;
    } catch { /* Local access is still removed; owner can revoke in Google Security if remote revoke fails. */ }
  }
  const stamp = now();
  await env.DB.batch([
    q(env, "DELETE FROM marketing_credentials WHERE provider='google'"),
    q(env, "UPDATE marketing_connections SET status='not_connected',account_label=NULL,scopes='[]',api_verified_at=NULL,last_checked_at=NULL,updated_at=? WHERE provider IN ('google_search_console','google_analytics','google_business')", stamp),
    auditStmt(env, actor, 'marketing.oauth.disconnected', `Google credential removed; provider revocation ${revoked ? 'succeeded' : 'not confirmed'}`),
  ]);
  return { ok: true, revoked };
}

async function googleReadToken(env, requiredScope) {
  const credential = await one(env, "SELECT * FROM marketing_credentials WHERE provider='google'");
  if (!credential) fail(409, 'Connect a Google account first');
  const scopes = JSON.parse(credential.scopes || '[]');
  if (!scopes.includes(requiredScope)) fail(403, 'Reconnect Google and grant the required read-only permission');
  if (!googleCredentialsReady(env)) fail(503, 'Google connection credentials or token encryption key are not configured');
  const refreshToken = await decryptMarketingToken(env, credential.refresh_token_ciphertext, credential.refresh_token_iv);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_OAUTH_CLIENT_ID, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(12000),
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token) fail(response.status === 400 ? 409 : 502, 'Google access could not be refreshed. Reconnect the account and try again.');
  return { accessToken: token.access_token, accountLabel: credential.account_label };
}

async function googleGet(accessToken, url, init = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${accessToken}`, ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers }, signal: AbortSignal.timeout(12000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) fail(response.status === 403 ? 403 : response.status === 401 ? 409 : 502, response.status === 403 ? 'Google granted the scope, but this account or property lacks API access' : 'Google read request failed. Check API access and reconnect if needed.');
  return result;
}

const googleChecked = async (env, providers, actor) => {
  const stamp = now();
  await env.DB.batch([
    ...providers.map((provider) => q(env, "UPDATE marketing_connections SET status='connected',api_verified_at=?,last_checked_at=?,updated_at=? WHERE provider=?", stamp, stamp, stamp, provider)),
    auditStmt(env, actor || 'owner', 'marketing.google.read_verified', providers.join(', ')),
  ]);
};

// Owner-only, bounded read-only sync endpoints. Tokens are refreshed in memory and never persisted.
export async function readGoogleSearchConsole(env, actor) {
  const { accessToken, accountLabel } = await googleReadToken(env, 'https://www.googleapis.com/auth/webmasters.readonly');
  const sitesData = await googleGet(accessToken, 'https://www.googleapis.com/webmasters/v3/sites');
  const sites = (sitesData.siteEntry || []).filter((site) => ['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(site.permissionLevel)).slice(0, 5);
  const end = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const start = new Date(Date.parse(`${end}T00:00:00Z`) - 27 * 86400000).toISOString().slice(0, 10);
  const properties = [];
  for (const site of sites) {
    const report = await googleGet(accessToken, `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site.siteUrl)}/searchAnalytics/query`, {
      method: 'POST', body: JSON.stringify({ startDate: start, endDate: end, dimensions: ['query'], rowLimit: 10 }),
    });
    properties.push({ siteUrl: site.siteUrl, permissionLevel: site.permissionLevel, rows: (report.rows || []).map((row) => ({ query: String(row.keys?.[0] || ''), clicks: Number(row.clicks || 0), impressions: Number(row.impressions || 0), ctr: Number(row.ctr || 0), position: Number(row.position || 0) })) });
  }
  await googleChecked(env, ['google_search_console'], actor);
  return { account: accountLabel, startDate: start, endDate: end, properties };
}

export async function readGoogleAnalytics(env, actor) {
  const { accessToken, accountLabel } = await googleReadToken(env, 'https://www.googleapis.com/auth/analytics.readonly');
  const summary = await googleGet(accessToken, 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=10');
  const properties = [];
  for (const account of (summary.accountSummaries || [])) {
    for (const property of (account.propertySummaries || [])) {
      const id = String(property.property || '').match(/^properties\/(\d{1,20})$/)?.[1];
      if (!id || properties.length >= 5) continue;
      const report = await googleGet(accessToken, `https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, {
        method: 'POST', body: JSON.stringify({ dateRanges: [{ startDate: '28daysAgo', endDate: 'yesterday' }], dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'conversions' }], limit: 31 }),
      });
      properties.push({ property: property.property, displayName: String(property.displayName || '').slice(0, 120), rows: (report.rows || []).map((row) => ({ date: row.dimensionValues?.[0]?.value || '', sessions: Number(row.metricValues?.[0]?.value || 0), activeUsers: Number(row.metricValues?.[1]?.value || 0), conversions: Number(row.metricValues?.[2]?.value || 0) })) });
    }
    if (properties.length >= 5) break;
  }
  await googleChecked(env, ['google_analytics'], actor);
  return { account: accountLabel, properties };
}

export const MARKETING_PLATFORMS = [
  { id: 'own_site', name: 'Fox Digital website', api: 'Website CMS', connection: 'Site content is prepared as a draft. Publishing to the production site still requires an owner-reviewed code deployment.' },
  { id: 'reddit', name: 'Reddit', api: 'Reddit API', connection: 'Manual posting only; check subreddit self-promotion rules. API access and moderator rules vary.' },
  { id: 'classifieds', name: 'Free classifieds', api: 'Manual placement', connection: 'Manual posting only; check each site’s rules and avoid paid boosts.' },
  { id: 'facebook', name: 'Facebook Pages', api: 'Meta Graph API', connection: 'Meta developer app, Page access token, page publishing permission and app review.' },
  { id: 'instagram', name: 'Instagram Business', api: 'Instagram Graph API', connection: 'Instagram professional account linked to a Facebook Page, Meta app review and publishing permission.' },
  { id: 'tiktok', name: 'TikTok', api: 'TikTok Content Posting API', connection: 'TikTok developer app, creator OAuth, Content Posting API approval and audit.' },
  { id: 'linkedin', name: 'LinkedIn', api: 'LinkedIn Posts API', connection: 'LinkedIn developer app, OAuth and member or organisation posting permission.' },
  { id: 'x', name: 'X', api: 'X API', connection: 'X developer account and API access. X API posting is not assumed to be free.' },
  { id: 'google_business', name: 'Google Business Profile', api: 'Business Profile API', connection: 'Verified eligible Business Profile, Google OAuth and approved Business Profile API access.' },
  { id: 'google_search_console', name: 'Google Search Console', api: 'Search Console API', connection: 'Verified site property and read-only Google OAuth consent.' },
  { id: 'google_analytics', name: 'Google Analytics', api: 'Google Analytics Data API', connection: 'GA4 property and read-only Google OAuth consent.' },
  { id: 'google_ads', name: 'Google Ads', api: 'Google Ads API', connection: 'Google Ads account and developer token. Campaign activation remains disabled.' },
];

const PLATFORM_IDS = new Set(MARKETING_PLATFORMS.map((p) => p.id));
const xml = (value) => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
function imageLines(value, max = 30, count = 3) {
  const words = String(value || '').replace(/https?:\/\/\S+/g, '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if ((line ? `${line} ${word}` : word).length > max && line) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
    if (lines.length === count) break;
  }
  if (line && lines.length < count) lines.push(line);
  if (lines.length === count && words.join(' ').length > lines.join(' ').length) lines[count - 1] = lines[count - 1].slice(0, max - 1) + '…';
  return lines;
}

// Deterministic, locally rendered branded creative: no external image API or charge.
export function buildPromoSvg(title, body) {
  const headline = imageLines(title, 24, 2);
  const detail = imageLines(body.split(/\n|\./)[0], 37, 3);
  const heading = headline.map((line, i) => `<text x="92" y="${475 + i * 92}" class="headline">${xml(line)}</text>`).join('');
  const copy = detail.map((line, i) => `<text x="96" y="${710 + i * 50}" class="detail">${xml(line)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080" role="img" aria-labelledby="title desc"><title id="title">${xml(title)}</title><desc id="desc">Fox Digital organic promotion graphic. ${xml(body.slice(0, 180))}</desc><rect width="1080" height="1080" fill="#080b09"/><path d="M0 0h1080v1080H820z" fill="#111613"/><path d="M0 0h1080M0 1064h1080" stroke="#68c938" stroke-width="3"/><path d="M850 0 1080 0 1080 230" fill="none" stroke="#68c938" stroke-width="2" opacity=".8"/><g fill="none" stroke-linejoin="round"><path d="m420 275 47-39 39 39 39-39 47 39-16 84-30 49-40 33-40-33-30-49z" stroke="#68c938" stroke-width="8"/><path d="m448 302 38 36 20-28 20 28 38-36" stroke="#c9d0cb" stroke-width="6"/><circle cx="473" cy="296" r="5" fill="#68c938" stroke="none"/><circle cx="539" cy="296" r="5" fill="#68c938" stroke="none"/><path d="m490 350 16 17 17-17" stroke="#c9d0cb" stroke-width="5"/></g><text x="540" y="130" text-anchor="middle" class="brand">FOX <tspan fill="#68c938">DIGITAL</tspan></text><text x="96" y="430" class="eyebrow">DIGITAL SOLUTIONS · HOSTING · AUTOMATION</text>${heading}${copy}<text x="96" y="980" class="url">foxdigital.pages.dev</text><style>.brand{font:700 36px Arial,sans-serif;letter-spacing:6px;fill:#c9d0cb}.eyebrow{font:700 18px Arial,sans-serif;letter-spacing:4px;fill:#68c938}.headline{font:700 70px Arial,sans-serif;fill:#c9d0cb}.detail{font:400 32px Arial,sans-serif;fill:#b9c2bc}.url{font:600 24px Arial,sans-serif;letter-spacing:2px;fill:#68c938}</style></svg>`;
}
const safeInt = (value, name, max = 1_000_000_000) => {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n) || n < 0 || n > max) fail(400, `${name} must be a whole number between 0 and ${max}`);
  return n;
};
const isoDate = (value, name) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) fail(400, `${name} must be a valid YYYY-MM-DD date`);
  return String(value);
};

export async function marketingOverview(env) {
  const [connections, campaigns, content, metrics, publications, reports, recentMetrics, assets] = await Promise.all([
    all(env, 'SELECT provider,status,account_label,scopes,last_checked_at,updated_at FROM marketing_connections ORDER BY provider'),
    all(env, 'SELECT * FROM marketing_campaigns ORDER BY updated_at DESC LIMIT 30'),
    all(env, 'SELECT id,campaign_id,channel,kind,title,body,status,created_at,scheduled_at,posted_at,published_url FROM marketing_content ORDER BY COALESCE(scheduled_at,created_at) DESC LIMIT 100'),
    one(env, 'SELECT COALESCE(SUM(impressions),0) AS impressions,COALESCE(SUM(clicks),0) AS clicks,COALESCE(SUM(leads),0) AS leads,COALESCE(SUM(conversions),0) AS conversions,COALESCE(SUM(spend_pence),0) AS spend_pence FROM marketing_metrics'),
    all(env, 'SELECT p.*,c.title,c.channel,c.status AS content_status FROM marketing_publications p JOIN marketing_content c ON c.id=p.content_id ORDER BY p.scheduled_at DESC LIMIT 50'),
    all(env, 'SELECT * FROM marketing_reports ORDER BY period_end DESC LIMIT 12'),
    all(env, 'SELECT metric_date,provider,impressions,clicks,leads,conversions,spend_pence FROM marketing_metrics ORDER BY metric_date DESC LIMIT 30'),
    all(env, 'SELECT id,content_id,media_type,svg_content,created_at FROM marketing_assets ORDER BY created_at DESC LIMIT 100'),
  ]);
  const statuses = Object.fromEntries(connections.map((row) => [row.provider, row.status]));
  return {
    platforms: MARKETING_PLATFORMS.map((platform) => ({ ...platform, status: statuses[platform.id] || 'not_connected', canPublishAutomatically: false })),
    campaigns, content, publications, reports, assets,
    metrics: { ...metrics, conversion_rate: metrics.clicks ? Number((metrics.conversions / metrics.clicks).toFixed(4)) : 0, organic_only: true },
    recentMetrics,
  };
}

export async function createCampaign(env, body) {
  const name = text(body.name, 'Campaign name', { max: 120, required: true });
  const objective = text(body.objective, 'Campaign objective', { max: 1000, required: true, multiline: true });
  const channel = text(body.channel, 'Platform', { max: 40, required: true });
  if (!PLATFORM_IDS.has(channel)) fail(400, 'Choose a supported organic marketing platform');
  if (Number(body.budget || 0) !== 0 || body.paid === true) fail(403, 'Paid campaigns are disabled; no marketing spend is permitted');
  const startsAt = body.startsAt ? isoDate(body.startsAt, 'Start date') : null;
  const endsAt = body.endsAt ? isoDate(body.endsAt, 'End date') : null;
  if (startsAt && endsAt && endsAt < startsAt) fail(400, 'End date must be on or after the start date');
  const id = uid(), stamp = now();
  await env.DB.batch([
    q(env, "INSERT INTO marketing_campaigns (id,name,objective,channel,status,starts_at,ends_at,created_at,updated_at) VALUES (?,?,?,?,'planned',?,?,?,?)", id, name, objective, channel, startsAt, endsAt, stamp, stamp),
    auditStmt(env, 'owner', 'marketing.campaign.created', `${id}: ${name} (${channel}); £0 spend`),
  ]);
  return { id };
}

export async function updateCampaignStatus(env, campaignId, body) {
  const status = text(body.status, 'Campaign status', { max: 20, required: true });
  if (!['active', 'paused', 'complete'].includes(status)) fail(400, 'Campaign status must be active, paused or complete');
  const campaign = await one(env, 'SELECT * FROM marketing_campaigns WHERE id=?', campaignId);
  if (!campaign) fail(404, 'Campaign not found');
  if (campaign.channel === 'google_ads' && status === 'active') fail(403, 'Google Ads activation is disabled. Paid campaigns require separate explicit owner approval.');
  const today = now().slice(0, 10);
  if (status === 'active' && (campaign.starts_at && campaign.starts_at > today || campaign.ends_at && campaign.ends_at < today)) fail(409, 'Campaign dates are outside the active window');
  await env.DB.batch([
    q(env, 'UPDATE marketing_campaigns SET status=?,updated_at=? WHERE id=?', status, now(), campaignId),
    auditStmt(env, 'owner', 'marketing.campaign.status', `${campaignId}: ${status}; £0 spend`),
  ]);
  return { ok: true };
}

export async function scheduleContent(env, contentId, body) {
  const post = await one(env, 'SELECT * FROM marketing_content WHERE id=?', contentId);
  if (!post) fail(404, 'Marketing content not found');
  if (post.status !== 'approved') fail(409, 'Owner approval is required before scheduling content');
  const scheduledTime = Date.parse(body.scheduledAt || '');
  if (!Number.isFinite(scheduledTime) || scheduledTime < Date.now()) fail(400, 'Choose a valid future schedule time');
  const scheduledAt = new Date(scheduledTime).toISOString();
  const provider = text(body.provider || post.channel, 'Platform', { max: 40, required: true });
  if (!PLATFORM_IDS.has(provider)) fail(400, 'Choose a supported marketing platform');
  const campaignId = body.campaignId ? text(body.campaignId, 'Campaign ID', { max: 80 }) : null;
  if (campaignId && !await one(env, 'SELECT id FROM marketing_campaigns WHERE id=?', campaignId)) fail(404, 'Campaign not found');
  const existing = await one(env, 'SELECT id,status FROM marketing_publications WHERE content_id=?', contentId);
  if (existing && !['scheduled', 'manual_required', 'failed', 'cancelled'].includes(existing.status)) fail(409, 'This content has already been published');
  const id = existing?.id || uid(), stamp = now();
  await env.DB.batch([
    q(env, 'UPDATE marketing_content SET campaign_id=?,scheduled_at=? WHERE id=?', campaignId, scheduledAt, contentId),
    q(env, "INSERT INTO marketing_publications (id,content_id,provider,scheduled_at,status,attempts,created_at,updated_at) VALUES (?,?,?,?,'scheduled',0,?,?) ON CONFLICT(content_id) DO UPDATE SET provider=excluded.provider,scheduled_at=excluded.scheduled_at,status='scheduled',attempts=0,last_error=NULL,updated_at=excluded.updated_at WHERE marketing_publications.status IN ('scheduled','manual_required','failed','cancelled')", id, contentId, provider, scheduledAt, stamp, stamp),
    auditStmt(env, 'owner', 'marketing.content.scheduled', `${contentId} on ${provider} at ${scheduledAt}`),
  ]);
  const job = await one(env, 'SELECT id,status,scheduled_at FROM marketing_publications WHERE content_id=? AND provider=?', contentId, provider);
  if (job.status !== 'scheduled' || job.scheduled_at !== scheduledAt) fail(409, 'This post has already been published and cannot be rescheduled');
  return job;
}

// There are currently no verified publishing adapters. Due posts are explicitly
// surfaced for manual publication; they are never silently marked as published.
export async function processDueMarketing(env, actor = 'cron', limit = 10) {
  if (await isStopped(env)) return 0;
  const due = await all(env, "SELECT p.id,p.content_id,p.provider FROM marketing_publications p JOIN marketing_content c ON c.id=p.content_id WHERE p.status='scheduled' AND p.scheduled_at<=? AND c.status='approved' ORDER BY p.scheduled_at LIMIT ?", now(), Math.max(1, Math.min(20, limit)));
  let marked = 0;
  for (const job of due) {
    const result = await run(env, "UPDATE marketing_publications SET status='manual_required',last_error='No verified platform publishing connection is configured',updated_at=? WHERE id=? AND status='scheduled'", now(), job.id);
    if (result.meta.changes) {
      marked++;
      await auditStmt(env, actor, 'marketing.publication.manual_required', `${job.content_id} on ${job.provider}: no verified API connection`).run();
    }
  }
  return marked;
}

export async function markMarketingPosted(env, contentId, body = {}) {
  const url = body.url ? httpsUrl(body.url, 'Published post URL') : '';
  const providerPostId = text(body.externalPostId, 'External post ID', { max: 200 });
  const result = await run(env, "UPDATE marketing_content SET status='posted',posted_at=?,published_url=CASE WHEN ?='' THEN published_url ELSE ? END WHERE id=? AND status='approved'", now(), url, url, contentId);
  if (!result.meta.changes) fail(409, 'Approve the content before marking it posted');
  await env.DB.batch([
    q(env, "UPDATE marketing_publications SET status='published',external_post_id=?,published_url=CASE WHEN ?='' THEN published_url ELSE ? END,last_error=NULL,updated_at=? WHERE content_id=? AND status IN ('scheduled','manual_required')", providerPostId || null, url, url, now(), contentId),
    auditStmt(env, 'owner', 'marketing.posted', `${contentId}${url ? ` ${url}` : ''}`),
  ]);
  return { ok: true };
}

export async function recordMarketingMetrics(env, body) {
  const provider = text(body.provider, 'Platform', { max: 40, required: true });
  if (!PLATFORM_IDS.has(provider)) fail(400, 'Choose a supported marketing platform');
  const contentId = body.contentId ? text(body.contentId, 'Content ID', { max: 80 }) : null;
  const campaignId = body.campaignId ? text(body.campaignId, 'Campaign ID', { max: 80 }) : null;
  if (contentId && !await one(env, 'SELECT id FROM marketing_content WHERE id=?', contentId)) fail(404, 'Marketing content not found');
  if (campaignId && !await one(env, 'SELECT id FROM marketing_campaigns WHERE id=?', campaignId)) fail(404, 'Campaign not found');
  const spend = safeInt(body.spendPence, 'Spend');
  if (spend !== 0) fail(403, 'Marketing spend must remain £0. Paid advertising and spend tracking are disabled');
  const date = isoDate(body.date, 'Metric date');
  const values = [safeInt(body.impressions, 'Impressions'), safeInt(body.clicks, 'Clicks'), safeInt(body.leads, 'Leads'), safeInt(body.conversions, 'Conversions')];
  if (values[1] > values[0]) fail(400, 'Clicks cannot exceed impressions');
  const id = uid();
  await env.DB.batch([
    q(env, "INSERT INTO marketing_metrics (id,content_id,campaign_id,provider,metric_date,impressions,clicks,leads,conversions,spend_pence,source,created_at) VALUES (?,?,?,?,?,?,?,?,?,0,'manual',?)", id, contentId, campaignId, provider, date, ...values, now()),
    auditStmt(env, 'owner', 'marketing.metrics.recorded', `${provider} ${date}; ${values[0]} impressions; ${values[1]} clicks; ${values[2]} leads; ${values[3]} conversions; £0 spend`),
  ]);
  return { id };
}

const mondayOf = (date) => {
  const d = new Date(date); d.setUTCHours(0, 0, 0, 0);
  const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
};

export async function createWeeklyMarketingReport(env) {
  const periodStart = mondayOf(Date.now() - 7 * 864e5);
  const periodEnd = new Date(Date.parse(`${periodStart}T00:00:00Z`) + 6 * 864e5).toISOString().slice(0, 10);
  const existing = await one(env, 'SELECT id FROM marketing_reports WHERE period_start=? AND period_end=?', periodStart, periodEnd);
  if (existing) return { id: existing.id, created: false };
  const [metrics, posts, campaigns, due, leadDemand, channelPerformance] = await Promise.all([
    one(env, 'SELECT COALESCE(SUM(impressions),0) impressions,COALESCE(SUM(clicks),0) clicks,COALESCE(SUM(leads),0) leads,COALESCE(SUM(conversions),0) conversions,COALESCE(SUM(spend_pence),0) spend_pence FROM marketing_metrics WHERE metric_date BETWEEN ? AND ?', periodStart, periodEnd),
    one(env, "SELECT COUNT(*) AS published FROM marketing_content WHERE status='posted' AND date(posted_at) BETWEEN ? AND ?", periodStart, periodEnd),
    one(env, "SELECT COUNT(*) AS active FROM marketing_campaigns WHERE status='active' AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>=?)", periodEnd, periodStart),
    one(env, "SELECT COUNT(*) AS waiting FROM marketing_publications WHERE status IN ('scheduled','manual_required')"),
    all(env, "SELECT service_type,source,COUNT(*) AS enquiries FROM leads WHERE date(created_at) BETWEEN ? AND ? GROUP BY service_type,source ORDER BY enquiries DESC LIMIT 12", periodStart, periodEnd),
    all(env, 'SELECT provider,SUM(impressions) impressions,SUM(clicks) clicks,SUM(leads) leads,SUM(conversions) conversions FROM marketing_metrics WHERE metric_date BETWEEN ? AND ? GROUP BY provider ORDER BY conversions DESC,leads DESC,clicks DESC', periodStart, periodEnd),
  ]);
  const bestChannel = channelPerformance.filter((row) => Number(row.clicks) > 0).sort((a, b) => (Number(b.conversions) / Number(b.clicks)) - (Number(a.conversions) / Number(a.clicks)))[0];
  const report = {
    periodStart, periodEnd, postsPublished: Number(posts.published || 0), activeCampaigns: Number(campaigns.active || 0), inboundEnquiriesByServiceAndSource: leadDemand,
    channelPerformance: channelPerformance.map((row) => ({ ...row, conversionRate: Number(row.clicks) ? Number((row.conversions / row.clicks).toFixed(4)) : 0 })),
    scheduledOrManualPosts: Number(due.waiting || 0), metrics: { impressions: Number(metrics.impressions || 0), clicks: Number(metrics.clicks || 0), leads: Number(metrics.leads || 0), conversions: Number(metrics.conversions || 0), spendPence: 0, conversionRate: metrics.clicks ? Number((metrics.conversions / metrics.clicks).toFixed(4)) : 0 },
    conclusions: bestChannel ? [`${bestChannel.provider} currently has the strongest observed click-to-conversion rate (${(100 * bestChannel.conversions / bestChannel.clicks).toFixed(1)}%) in the recorded data. This is directional while sample sizes remain small.`] : Number(metrics.clicks || 0) ? ['Performance is based on owner-entered or connected first-party metrics. More channel-level conversion data is needed to compare results.'] : ['No platform analytics have been connected or entered for this period. Connect a read-only analytics source or record verified metrics before drawing conclusions.'],
    nextSteps: Number(due.waiting || 0) ? ['Review the marketing calendar and manually publish posts due on platforms without a verified API connection.'] : bestChannel ? [`Prepare the next organic test for ${bestChannel.provider} and compare it with this week's results.`] : ['Prepare and approve one organic post for the coming week.'],
    paidAdvertising: 'Disabled; no spend authorized.',
  };
  const id = uid();
  await env.DB.batch([
    q(env, 'INSERT OR IGNORE INTO marketing_reports (id,period_start,period_end,report_json,created_at) VALUES (?,?,?,?,?)', id, periodStart, periodEnd, JSON.stringify(report), now()),
    auditStmt(env, 'cron', 'marketing.report.created', `${periodStart} to ${periodEnd}`),
  ]);
  const stored = await one(env, 'SELECT id FROM marketing_reports WHERE period_start=? AND period_end=?', periodStart, periodEnd);
  return { id: stored.id, created: stored.id === id, report };
}
