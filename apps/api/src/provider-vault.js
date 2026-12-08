// Encrypted API-key vault. Keys are always disabled on creation; provider inference is
// intentionally not wired until per-request pricing and spend approval are implemented.
import { q, all, one, uid, now, fail } from './lib.js';

const PROVIDERS = new Set(['openai', 'anthropic', 'google', 'groq', 'openrouter']);
const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

async function cryptoKey(env) {
  const master = env.AI_KEY_ENCRYPTION_KEY;
  if (typeof master !== 'string' || master.length < 32) fail(503, 'Configure AI_KEY_ENCRYPTION_KEY as a Worker secret (at least 32 characters) before saving provider keys');
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(master));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function save(env, { provider, label, model, apiKey }) {
  if (!PROVIDERS.has(provider)) fail(400, 'Unsupported provider');
  if (!apiKey || apiKey.length < 12 || apiKey.length > 4096) fail(400, 'API key length is invalid');
  const key = await cryptoKey(env);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, enc.encode(apiKey));
  const fingerprint = (await crypto.subtle.digest('SHA-256', enc.encode(apiKey)));
  const fingerprintHex = [...new Uint8Array(fingerprint)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const id = uid(), stamp = now();
  await q(env, 'INSERT INTO provider_credentials (id,provider,label,model,ciphertext,nonce,key_fingerprint,enabled,monthly_budget_pence,created_at,updated_at) VALUES (?,?,?,?,?,?,?,0,0,?,?)',
    id, provider, label, model, b64(ciphertext), b64(nonce), fingerprintHex.slice(-8), stamp, stamp).run();
  return { id, provider, label, model, enabled: false, keyHint: '••••' + fingerprintHex.slice(-4), createdAt: stamp };
}

export async function list(env) {
  return all(env, 'SELECT id,provider,label,model,enabled,monthly_budget_pence,created_at,updated_at FROM provider_credentials ORDER BY created_at DESC');
}

export async function remove(env, id) {
  const result = await q(env, 'DELETE FROM provider_credentials WHERE id=?', id).run();
  return result.meta.changes > 0;
}

// Internal-only retrieval for a future guarded provider adapter. Never expose this from an API route.
export async function decryptForInternalUse(env, id) {
  const row = await one(env, 'SELECT * FROM provider_credentials WHERE id=? AND enabled=1', id);
  if (!row) return null;
  const key = await cryptoKey(env);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(row.nonce) }, key, unb64(row.ciphertext));
  return { provider: row.provider, model: row.model, apiKey: new TextDecoder().decode(plain), id: row.id };
}
