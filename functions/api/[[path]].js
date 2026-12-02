// Same-origin API proxy for the Cloudflare Pages frontend.
// Keeps the existing Worker, D1 database, Stripe webhooks and secrets in place.
const API_ORIGIN = "https://fox-digital.quinnlanfox20.workers.dev";

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.set('X-Fox-Digital-Public-Origin', 'https://foxdigital.pages.dev');
  return fetch(new Request(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: request.redirect }));
}

// Pages routes all /api/* requests through the existing Worker.

// Keep the public Pages hostname as the browser-visible API origin.
