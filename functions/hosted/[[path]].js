// Public customer-site proxy for the Cloudflare Pages frontend.
// Only the production Pages hostname may reach the existing Worker.
const API_ORIGIN = 'https://fox-digital.quinnlanfox20.workers.dev';

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  if (incoming.hostname !== 'foxdigital.pages.dev') {
    return Response.json({ error: 'Hosted sites are switched off on preview builds.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!incoming.pathname.startsWith('/hosted/')) {
    return Response.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } });
  }
  const target = new URL(incoming.pathname + incoming.search, API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.set('X-Fox-Digital-Public-Origin', 'https://foxdigital.pages.dev');
  return fetch(new Request(target, {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    redirect: request.redirect,
  }));
}
