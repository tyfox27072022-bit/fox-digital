import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The generator writes a clean static build to apps/site/dist as part of this test.
await import('../apps/site/build.js');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'apps/site/dist');
const read = (name) => readFileSync(join(output, name), 'utf8');
const config = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));

test('public site emits canonical metadata, sitemap and safe indexing controls', () => {
  const home = read('index.html');
  const status = read('status.html');
  const account = read('account.html');
  const canonical = 'https://fox-digital.quinnlanfox20.workers.dev/';
  assert.match(home, new RegExp(`<link rel="canonical" href="${canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`));
  assert.match(home, /property="og:title"/);
  assert.match(home, /property="og:image"/);
  assert.match(home, new RegExp(`name="google-site-verification" content="${config.googleSiteVerification}"`));
  assert.match(status, /name="robots" content="noindex, nofollow"/);
  assert.match(account, /name="robots" content="noindex, nofollow"/);
  assert.match(account, /Customer account/);
  assert.match(account, /account\.js/);
  assert.match(read('account.js'), /customer\/dashboard/);
  assert.doesNotMatch(status, /application\/ld\+json/);

  const robots = read('robots.txt');
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/fox-digital\.quinnlanfox20\.workers\.dev\/sitemap\.xml/);

  const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(urls, [
    'https://fox-digital.quinnlanfox20.workers.dev/',
    'https://fox-digital.quinnlanfox20.workers.dev/pricing.html',
    'https://fox-digital.quinnlanfox20.workers.dev/portfolio.html',
    'https://fox-digital.quinnlanfox20.workers.dev/payment.html',
  ]);
  assert.equal(urls.some((url) => url.endsWith('/account.html')), false, 'account page is private and not in the public sitemap');
});

test('home page Organization JSON-LD is valid and does not invent ratings or addresses', () => {
  const home = read('index.html');
  const json = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(json, 'Organization JSON-LD is present on home');
  const data = JSON.parse(json);
  assert.equal(data['@type'], 'Organization');
  assert.equal(data.name, 'Fox Digital');
  assert.equal(data.url, 'https://fox-digital.quinnlanfox20.workers.dev/');
  assert.equal('address' in data, false);
  assert.equal('aggregateRating' in data, false);
});

test('built site includes framing, content-type, permissions and dashboard indexing protections', () => {
  const headers = read('_headers');
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /X-Frame-Options: DENY/);
  assert.match(headers, /object-src 'none'/);
  assert.match(headers, /Permissions-Policy: camera=\(\), microphone=\(\), geolocation=\(\)/);
  assert.match(headers, /\/app\/\*[\s\S]*?X-Robots-Tag: noindex, nofollow/);
});
