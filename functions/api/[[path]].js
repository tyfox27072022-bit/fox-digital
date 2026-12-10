// Same-origin API proxy for the Cloudflare Pages frontend.
// Keeps the existing Worker, D1 database, Stripe webhooks and secrets in place.
const API_ORIGIN = "https://fox-digital.quinnlanfox20.workers.dev";

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  // Branch previews must never read or write live customer data or payments.
  if (incoming.hostname !== 'foxdigital.pages.dev') {
    return Response.json({ error: 'The live API is switched off on preview builds.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  // Customer websites are served by the Worker at /hosted/<slug>/... .
  // Forward this dedicated public path as well as /api/* without opening other routes.
  if (!incoming.pathname.startsWith('/api/') && !incoming.pathname.startsWith('/hosted/')) {
    return Response.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const target = new URL(incoming.pathname + incoming.search, API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.set('X-Fox-Digital-Public-Origin', 'https://foxdigital.pages.dev');
  return fetch(new Request(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: request.redirect }));
}

// Pages routes /api/* and /hosted/* through the existing Worker.

// Keep the public Pages hostname as the browser-visible API origin.
