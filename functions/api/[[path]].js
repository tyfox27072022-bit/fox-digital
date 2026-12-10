// Same-origin API proxy for the Cloudflare Pages frontend.
// Keeps the existing Worker, D1 database, Stripe webhooks and secrets in place.
const API_ORIGIN = "https://fox-digital.quinnlanfox20.workers.dev";

export async function onRequest({ request, env }) {
  const incoming = new URL(request.url);
  // Branch previews must never read or write live customer data or payments.
  if (incoming.hostname !== 'foxdigital.pages.dev') {
    return Response.json({ error: 'The live API is switched off on preview builds.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const target = new URL(incoming.pathname + incoming.search, API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.set('X-Fox-Digital-Public-Origin', 'https://foxdigital.pages.dev');
  const forwarded = new Request(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: request.redirect, duplex: 'half' });
  // A public fetch() to the Worker replaces CF-Connecting-IP with one shared Cloudflare address, so all
  // visitors would share the sign-in and enquiry rate limits. A service binding named API avoids that.
  return env?.API ? env.API.fetch(forwarded) : fetch(forwarded);
}

// Pages routes all /api/* requests through the existing Worker.

// Keep the public Pages hostname as the browser-visible API origin.
