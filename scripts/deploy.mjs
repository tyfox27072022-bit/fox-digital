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
writeFileSync('wrangler.toml', readFileSync('wrangler.toml', 'utf8').replace(/database_id = ".*"/, `database_id = "${db.uuid}"`));
rl.close();

process.env.API_URL = ''; // site, dashboard and API share one address
await import('./build.mjs');
wrangler(['d1', 'migrations', 'apply', 'fox-digital', '--remote']);
wrangler(['deploy']);

let existing = wrangler(['secret', 'list'], { capture: true });
const hasSecret = (name) => new RegExp(`\\b${name}\\b`).test(existing);
for (const name of ['AUTH_PEPPER', 'OTP_PEPPER']) {
  if (!hasSecret(name)) {
    wrangler(['secret', 'put', name], { input: randomBytes(32).toString('hex') });
    existing += `\n${name}`;
  }
}
let firstSetupToken = '';
if (!hasSecret('SETUP_TOKEN')) {
  firstSetupToken = randomBytes(16).toString('hex');
  wrangler(['secret', 'put', 'SETUP_TOKEN'], { input: firstSetupToken });
  existing += '\nSETUP_TOKEN';
}
for (const name of ['OWNER_EMAIL', 'RESEND_API_KEY', 'RESEND_FROM']) {
  if (!hasSecret(name)) {
    console.log(`\nCloudflare will securely prompt for ${name}. Use your verified owner inbox, Resend API key, and verified sender address.`);
    wrangler(['secret', 'put', name]);
    existing += `\n${name}`;
  }
}
if (firstSetupToken) console.log(`\nSETUP TOKEN (copy now, used once to create your owner account):\n${firstSetupToken}\n`);
console.log('\nDone. Open the workers.dev address shown above. The dashboard is at /app/.');
