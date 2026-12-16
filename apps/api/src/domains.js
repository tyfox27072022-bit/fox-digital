// Proves the customer controls a domain before it is switched on: a TXT record only their DNS can publish.
import { sha256, fail } from './lib.js';

export async function domainRecord(env, siteId, domain) {
  // Domain ownership challenges must be unpredictable. Never fall back to a
  // public/default secret: doing so would let anyone who knows a site ID
  // calculate the TXT value and claim a custom domain.
  if (typeof env.AUTH_PEPPER !== 'string' || env.AUTH_PEPPER.length < 32) {
    fail(503, 'Domain verification is temporarily unavailable because its security secret is not configured.');
  }
  const code = (await sha256(`${env.AUTH_PEPPER}:domain:${siteId}:${domain}`)).slice(0, 32);
  return { type: 'TXT', name: `_foxdigital.${domain}`, value: `fox-verify=${code}` };
}

export async function verifyDomain(env, siteId, domain) {
  const record = await domainRecord(env, siteId, domain);
  let answers;
  try {
    const res = await (env.DNS_FETCH || fetch)(`https://cloudflare-dns.com/dns-query?type=TXT&name=${encodeURIComponent(record.name)}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error('lookup failed');
    answers = (await res.json()).Answer || [];
  } catch { fail(502, 'Could not check DNS just now. Try again.'); }
  if (!answers.some((a) => String(a.data).replace(/["\\s]/g, '') === record.value)) {
    fail(409, `Ownership not verified. Add a TXT record named ${record.name} with the value ${record.value}. DNS changes can take up to 48 hours.`);
  }
}
