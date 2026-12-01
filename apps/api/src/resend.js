import { fail } from './lib.js';

export const resendReady = (env) => Boolean(env.RESEND_API_KEY && env.RESEND_FROM);

export async function sendResendEmail(env, { to, subject, text, html, idempotencyKey }) {
  if (!resendReady(env)) fail(503, 'Email sending is not configured');
  if (!/^[^\r\n]{3,200}$/.test(env.RESEND_FROM) || !Array.isArray(to) || !to.length ||
      to.some((address) => typeof address !== 'string' || address.length > 254)) {
    fail(503, 'Email sending is not configured');
  }
  const fetcher = env.RESEND_FETCH || fetch;
  const response = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({ from: env.RESEND_FROM, to, subject, text, html }),
  });
  if (!response.ok) fail(503, 'The verification email could not be sent');
  return response.json().catch(() => ({}));
}
