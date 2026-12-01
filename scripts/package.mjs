// Creates fox-digital.zip next to the project folder (uses tar on Windows 11, zip elsewhere).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, basename } from 'node:path';
import { rmSync } from 'node:fs';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const parent = dirname(root), name = basename(root), out = `${parent}/fox-digital.zip`;
rmSync(out, { force: true });
const skip = ['node_modules', 'dist', '.local', '.wrangler', '.git', '.dev.vars'];
const r = process.platform === 'win32'
  ? spawnSync('tar', ['-a', '-cf', out, ...skip.flatMap((s) => ['--exclude', s]), name], { cwd: parent, stdio: 'inherit' })
  : spawnSync('zip', ['-qr', out, name, '-x', ...skip.flatMap((s) => [`*/${s}/*`, `*/${s}`])], { cwd: parent, stdio: 'inherit' });
if (r.status !== 0) process.exit(1);
console.log(out);
