// Runs the whole system on this computer with no downloads and no Cloudflare account.
//   http://localhost:8787/       public site
//   http://localhost:8787/app/   owner dashboard
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, normalize, extname, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import worker from '../apps/api/src/index.js';
import { runStep, STEPS } from '../apps/api/src/agents.js';
import { createD1 } from './d1-shim.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = join(root, '.local');
mkdirSync(local, { recursive: true });
const secretsFile = join(local, 'secrets.json');
if (!existsSync(secretsFile)) writeFileSync(secretsFile, JSON.stringify({ SETUP_TOKEN: randomBytes(12).toString('hex'), AUTH_PEPPER: randomBytes(24).toString('hex') }, null, 2), { mode: 0o600 });
const env = { ...JSON.parse(readFileSync(secretsFile, 'utf8')), DB: createD1(join(local, 'fox.sqlite')).migrate() };
if (process.env.DISCORD_BOT_TOKEN) env.DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;

process.env.API_URL = '';
await import('./build.mjs');

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const port = Number(process.env.PORT) || 8787;
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 300_000) { res.writeHead(413).end(); return; } chunks.push(c); }
      const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const response = await worker.fetch(request, env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }).end(); return; }
    const isApp = url.pathname.startsWith('/app/');
    const base = join(root, isApp ? 'dist/public/app' : 'dist/public');
    let file = normalize(join(base, decodeURIComponent(url.pathname.slice(isApp ? 5 : 1)) || 'index.html'));
    if (!file.startsWith(base + sep)) throw new Error('outside root');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
  } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); }
}).listen(port, '127.0.0.1', () => {
  console.log(`\nSite:      http://localhost:${port}/\nDashboard: http://localhost:${port}/app/\nSetup token (first run only): ${env.SETUP_TOKEN}\nCtrl+C to stop.`);
});
setInterval(async () => { for (const s of Object.keys(STEPS)) await runStep(env, s); }, 6 * 3600e3).unref();
