import { gbp } from '../../../packages/shared/pricing.js';
import { esc, one, getSettings, fail } from './lib.js';

export async function invoiceHtml(env, invoiceId) {
  const i = await one(env, 'SELECT i.*, p.title, c.business_name AS client, c.contact_name, c.email, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=i.id) AS paid FROM invoices i JOIN projects p ON p.id=i.project_id LEFT JOIN customers c ON c.id=i.customer_id WHERE i.id=?', invoiceId);
  if (!i) fail(404, 'Invoice not found');
  const s = await getSettings(env);
  const due = i.status === 'issued' ? i.amount - i.paid : 0;
  const stripeCheckout = i.stripe_checkout_url && i.stripe_checkout_amount === due && i.stripe_checkout_expires_at > Math.floor(Date.now() / 1000) ? i.stripe_checkout_url : s.stripe_link;
  const date = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }) : 'Not issued');
  const bank = s.bank_account_number && s.bank_sort_code
    ? `<h2>Pay by UK bank transfer (preferred)</h2><p>Account name: ${esc(s.bank_account_name)}<br>Sort code: ${esc(s.bank_sort_code)}<br>Account number: ${esc(s.bank_account_number)}<br>Reference: <strong>${esc(i.number)}</strong></p>` : '';
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invoice ${esc(i.number)}</title>
<style>body{font:15px/1.6 system-ui,sans-serif;color:#14213d;max-width:44rem;margin:2rem auto;padding:0 1rem}h1{margin:0}h2{font-size:1rem;margin-top:2rem}table{width:100%;border-collapse:collapse;margin-top:1.5rem}td,th{border-bottom:1px solid #d8deea;padding:.6rem 0;text-align:left}td:last-child,th:last-child{text-align:right}.stamp{border:2px solid #b45309;color:#b45309;padding:.3rem .7rem;display:inline-block;font-weight:700}@media print{body{margin:0}}</style></head><body>
${i.status !== 'issued' ? `<p class="stamp">${esc(i.status.toUpperCase())}</p>` : ''}
<h1>${esc(s.business_name)}</h1><p>${esc(s.legal_name)}<br>${esc(s.business_address).replace(/\n/g, '<br>')}<br>${esc(s.contact_email)}</p>
<h2>Invoice ${esc(i.number)}</h2><p>Date: ${date(i.issued_at)}<br>Due: ${date(i.due_at)}</p>
<h2>Billed to</h2><p>${esc(i.client)}<br>${esc(i.contact_name)}<br>${esc(i.email)}</p>
<table><tr><th>Description</th><th>Amount</th></tr><tr><td>${esc(i.title)} (${i.kind === 'deposit' ? '50% deposit' : 'balance on delivery'})</td><td>${gbp(i.amount)}</td></tr><tr><td>Received</td><td>${gbp(i.paid)}</td></tr><tr><th>Amount due</th><th>${gbp(due)}</th></tr></table>
${due > 0 ? bank : ''}${due > 0 && stripeCheckout ? `<h2>Pay online</h2><p><a href="${esc(stripeCheckout)}">Pay securely with Stripe</a><br>Quote reference ${esc(i.number)}.</p>` : ''}${due > 0 && s.paypal_note ? `<p>${esc(s.paypal_note)}</p>` : ''}
</body></html>`;
}
