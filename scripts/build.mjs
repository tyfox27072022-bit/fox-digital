// Builds both Pages sites. API_URL env var (or site.config.json apiUrl) points them at the Worker.
import { cpSync, rmSync, mkdirSync, readdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const path = (p) => fileURLToPath(new URL(p, root));
const cfg = existsSync(path('site.config.json')) ? JSON.parse(readFileSync(path('site.config.json'), 'utf8')) : {};
const api = (process.env.API_URL ?? cfg.apiUrl ?? '').replace(/\/$/, '');

await import('../apps/site/build.js');

const out = path('apps/dashboard/dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of readdirSync(path('apps/dashboard'))) if (f !== 'dist') cpSync(path(`apps/dashboard/${f}`), `${out}/${f}`, { recursive: true });
writeFileSync(`${out}/config.js`, `window.FOX_API = ${JSON.stringify(api)};\n`);
writeFileSync(`${out}/_headers`, `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' ${api}; frame-src 'self' about:; base-uri 'none'; frame-ancestors 'none'
`);
console.log('Dashboard built to apps/dashboard/dist');

// What the Worker serves: public site at /, dashboard at /app/. The site's _headers file covers both.
const web = path('dist/public');
rmSync(web, { recursive: true, force: true });
cpSync(path('apps/site/dist'), web, { recursive: true });
cpSync(out, `${web}/app`, { recursive: true, filter: (f) => !f.endsWith('_headers') });
console.log('Combined web files in dist/public');
