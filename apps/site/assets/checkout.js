const root = document.getElementById('checkout-root');
const params = new URLSearchParams(location.search);
const sessionId = params.get('session_id');
const money = (p) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(p / 100);
const message = (text, error = false) => { root.innerHTML = ''; const p = document.createElement('p'); p.className = error ? 'error' : 'success'; p.textContent = text; root.append(p); };
async function start() {
  const form = document.getElementById('checkout-form');
  const catalog = document.getElementById('catalog');
  if (sessionId) {
    const r = await fetch(`${window.FOX_API}/api/public/checkout/order?session_id=${encodeURIComponent(sessionId)}`);
    const data = await r.json();
    if (!r.ok) return message(data.error || 'We could not find that order.', true);
    const o = data.order;
    root.innerHTML = `<section class="checkout-result"><span class="eyebrow">Order received</span><h2>${o.status === 'paid' ? 'Payment confirmed' : 'Payment processing'}</h2><p>Order reference <strong>${o.id.slice(0,8).toUpperCase()}</strong></p><ul>${o.items.map(x => `<li>${x.name} — ${money(x.amount)}${x.monthly ? '/month' : ''}</li>`).join('')}</ul><p class="checkout-total">Total: <strong>${money(o.total)}${o.items.some(x=>x.monthly) ? '/month' : ''}</strong></p><p>${o.status === 'paid' ? 'Thank you. We will contact you using the email supplied to confirm the next steps.' : 'Your payment is being confirmed securely. This page will update when confirmation arrives.'}</p><a class="button" href="account.html">Customer area</a></section>`;
    if (o.status !== 'paid') setTimeout(start, 4000);
    return;
  }
  if (!form || !catalog) return;
  const items = [...catalog.querySelectorAll('input[name="item"]:checked')].map(x => x.value);
  catalog.addEventListener('change', () => {
    const checked = [...catalog.querySelectorAll('input[name="item"]:checked')];
    const care = checked.some(x => x.value === 'care');
    checked.forEach(x => { if ((care && x.value !== 'care') || (!care && x.value === 'care')) x.checked = false; });
    document.getElementById('checkout-estimate').textContent = money([...catalog.querySelectorAll('input[name="item"]:checked')].reduce((sum,x)=>sum+Number(x.dataset.price),0));
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const selected = [...catalog.querySelectorAll('input[name="item"]:checked')].map(x => x.value);
    if (!selected.length) return message('Choose at least one service to continue.', true);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true; button.textContent = 'Preparing secure checkout…';
    try {
      const r = await fetch(`${window.FOX_API}/api/public/checkout/session`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: selected, email: form.email.value, contactName: form.contactName.value, businessName: form.businessName.value }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Checkout could not be started');
      const stripe = Stripe(data.publishableKey);
      const checkout = await stripe.initEmbeddedCheckout({ clientSecret: data.clientSecret });
      form.hidden = true; catalog.hidden = true;
      const mount = document.getElementById('embedded-checkout');
      mount.hidden = false; checkout.mount('#embedded-checkout');
    } catch (err) {
      message(err.message || 'Please try again.', true);
      button.disabled = false; button.textContent = 'Continue to secure payment';
    }
  });
}
start().catch(() => message('Checkout could not be loaded. Please refresh or contact us.', true));
