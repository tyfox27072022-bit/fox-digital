// Deploys to Cloudflare free tier. Safe to run again. Needs: npm install, and a free Cloudflare account.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const bin = 'node_modules/wrangler/bin/wrangler.js';
if (!existsSync(bin)) { console.error('Run "npm install" first.'); process.exit(1); }
function wrangler(args, { capture = false, input, allowFail = false } = {}) {
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', input, stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'] });
  if (r.status !== 0 && !allowFail) { console.error(`\nwrangler ${args[0]} failed. Fix the error above and run again.`); process.exit(1); }
  return r.stdout || '';
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, def) => (await rl.question(`${q} [${def}]: `)).trim() || def;
const cfg = JSON.parse(readFileSync('site.config.json', 'utf8'));
if (!cfg.legalName || !cfg.businessAddress || !cfg.contactEmail) {
  console.warn('\nWARNING: legalName, businessAddress and contactEmail are empty in site.config.json.\nUK sole traders trading under a business name must show these publicly.');
  if ((await ask('Deploy anyway for private testing? y/N', 'N')).toLowerCase() !== 'y') process.exit(1);
}

wrangler(['login']);
const findDb = () => JSON.parse(wrangler(['d1', 'list', '--json'], { capture: true })).find((d) => d.name === 'fox-digital');
let db = findDb();
if (!db) { wrangler(['d1', 'create', 'fox-digital'], { input: 'n\n' }); db = findDb(); }
if (!db) { console.error('Could not find the D1 database.'); process.exit(1); }
const projects = ['fox-digital-site', 'fox-digital-dashboard'];
for (const p of projects) wrangler(['pages', 'project', 'create', p, '--production-branch', 'main'], { allowFail: true, capture: true });
console.log('\nCheck the real addresses under Workers & Pages in the Cloudflare dashboard (names can get a suffix).');
cfg.siteUrl = (await ask('Public site URL', cfg.siteUrl || `https://${projects[0]}.pages.dev`)).replace(/\/$/, '');
cfg.dashboardUrl = (await ask('Dashboard URL', cfg.dashboardUrl || `https://${projects[1]}.pages.dev`)).replace(/\/$/, '');

let toml = readFileSync('wrangler.toml', 'utf8');
toml = toml.replace(/database_id = ".*"/, `database_id = "${db.uuid}"`).replace(/ALLOWED_ORIGINS = ".*"/, `ALLOWED_ORIGINS = "${cfg.siteUrl},${cfg.dashboardUrl}"`);
writeFileSync('wrangler.toml', toml);

wrangler(['d1', 'migrations', 'apply', 'fox-digital', '--remote']);
const out = wrangler(['deploy'], { capture: true });
console.log(out);
cfg.apiUrl = out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i)?.[0] || (await ask('Worker URL', cfg.apiUrl || 'https://fox-digital-api.YOUR-SUBDOMAIN.workers.dev'));
writeFileSync('site.config.json', JSON.stringify(cfg, null, 2) + '\n');

const existing = wrangler(['secret', 'list'], { capture: true });
if (!existing.includes('AUTH_PEPPER')) wrangler(['secret', 'put', 'AUTH_PEPPER'], { input: randomBytes(32).toString('hex') });
if (!existing.includes('SETUP_TOKEN')) {
  const token = randomBytes(16).toString('hex');
  wrangler(['secret', 'put', 'SETUP_TOKEN'], { input: token });
  console.log(`\nSETUP TOKEN (copy now, used once to create your owner account):\n${token}\n`);
}
rl.close();
process.env.API_URL = cfg.apiUrl;
await import('./build.mjs');
wrangler(['pages', 'deploy', 'apps/site/dist', '--project-name', projects[0], '--branch', 'main']);
wrangler(['pages', 'deploy', 'apps/dashboard/dist', '--project-name', projects[1], '--branch', 'main']);
console.log(`\nDone.\nSite:      ${cfg.siteUrl}\nDashboard: ${cfg.dashboardUrl}\nAPI:       ${cfg.apiUrl}`);
