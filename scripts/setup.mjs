import { spawnSync } from 'node:child_process';
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) { console.error(`Node.js 22.13 or newer is required (found ${process.versions.node}).`); process.exit(1); }
const run = (args) => spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { stdio: 'inherit', shell: process.platform === 'win32' }).status === 0;
if (!run(['test'])) { console.error('Tests failed.'); process.exit(1); }
await import('./build.mjs');
console.log('\nInstalling Wrangler (needed only for Cloudflare deployment)...');
if (!run(['install'])) console.warn('npm install failed. Local mode still works; retry before deploying.');
console.log('\nReady. Local demo: npm run dev    Deploy: npm run deploy');
