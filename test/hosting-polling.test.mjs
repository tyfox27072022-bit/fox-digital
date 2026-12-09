import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const hostingPage = await readFile(resolve(here, '../apps/site/assets/hosting.js'), 'utf8');

test('hosting checkout return polls the private site endpoint using POST JSON', () => {
  assert.match(
    hostingPage,
    /request\('\/api\/public\/hosting\/site',\s*'POST',\s*\{\s*token\s*\}\)/,
    'initial private hosting lookup must use POST with the token in the request body',
  );
  assert.match(
    hostingPage,
    /d\s*=\s*await request\('\/api\/public\/hosting\/site',\s*'POST',\s*\{\s*token\s*\}\)/,
    'checkout-return polling must use the same supported POST endpoint',
  );
  assert.doesNotMatch(
    hostingPage,
    /\/api\/public\/hosting\/site\?token=/,
    'private management tokens must never be placed in the polling URL',
  );
});
