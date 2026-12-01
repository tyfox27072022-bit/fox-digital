export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
export const addDays = (d) => new Date(Date.now() + d * 864e5).toISOString();

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

// ---------- D1 helpers ----------
export const q = (env, sql, ...args) => env.DB.prepare(sql).bind(...args);
export const all = async (env, sql, ...args) => (await q(env, sql, ...args).all()).results;
export const one = (env, sql, ...args) => q(env, sql, ...args).first();
export const run = (env, sql, ...args) => q(env, sql, ...args).run();

export const auditStmt = (env, actor, action, detail = '') =>
  q(env, 'INSERT INTO audit_logs (id, actor, action, detail, created_at) VALUES (?,?,?,?,?)', uid(), actor, action, String(detail).slice(0, 500), now());
export const audit = (env, actor, action, detail) => auditStmt(env, actor, action, detail).run();

export async function getSettings(env) {
  return Object.fromEntries((await all(env, 'SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
}
export const isStopped = async (env) => (await one(env, "SELECT value FROM settings WHERE key='emergency_stop'"))?.value === '1';

// One pending approval per (type, ref). Duplicate requests are ignored.
export const approvalStmt = (env, type, refId, title, payload = {}) =>
  q(env, 'INSERT OR IGNORE INTO approvals (id, type, ref_id, title, payload, created_at) VALUES (?,?,?,?,?,?)', uid(), type, refId, title, JSON.stringify(payload), now());

// ---------- crypto ----------
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export async function hmacSha256(secret, value) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
}
export const randomToken = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}
// Workers production caps PBKDF2 at 100,000 iterations. AUTH_PEPPER is an optional extra secret.
export async function hashPassword(env, password) {
  const iterations = Math.min(100000, Math.max(10000, Number(env.PBKDF2_ITERATIONS) || 100000));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${hex(salt)}$${await pbkdf2(password + (env.AUTH_PEPPER || ''), salt, iterations)}`;
}
export async function verifyPassword(env, password, stored) {
  const [, iterations, salt, hash] = stored.split('$');
  return safeEqual(await pbkdf2(password + (env.AUTH_PEPPER || ''), unhex(salt), Number(iterations)), hash);
}

// ---------- validation / output ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function text(value, field, { max = 200, required = false, multiline = false } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string' && typeof value !== 'number') fail(400, `${field} must be text`);
  let s = String(value).replace(multiline ? /[\u0000-\u0008\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]+/g, multiline ? '' : ' ').trim();
  if (required && !s) fail(400, `${field} is required`);
  if (s.length > max) fail(400, `${field} is too long (max ${max} characters)`);
  return s;
}
export function email(value, required = true) {
  const s = text(value, 'Email', { max: 254, required }).toLowerCase();
  if (s && !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i.test(s)) fail(400, 'Email address is not valid');
  return s;
}
export function pence(value, field = 'Amount') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 10_000_000) fail(400, `${field} must be a positive whole number of pence`);
  return n;
}
export const httpsUrl = (value, field = 'URL') => {
  const s = text(value, field, { max: 500 });
  if (s && !/^https:\/\/[^\s"'<>]+$/i.test(s)) fail(400, `${field} must start with https://`);
  return s;
};
