// This private page uses the enquiry status token as a bearer credential.
// Keep it in the URL fragment and send it only in same-origin POST bodies.
(function () {
  var root = document.getElementById('checkout');
  if (!root) return;
  var token = location.hash.slice(1);
  var apiBase = window.FOX_API || '';
  var money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

  function node(tag, value, cls) {
    var element = document.createElement(tag);
    if (value !== undefined && value !== null) element.textContent = value;
    if (cls) element.className = cls;
    return element;
  }
  function button(label, action, cls) {
    var item = node('button', label, cls || 'button');
    item.type = 'button';
    item.addEventListener('click', async function () {
      item.disabled = true;
      try { await action(); }
      catch (error) { showError(error.message || 'Could not open secure checkout. Please try again.'); }
      finally { item.disabled = false; }
    });
    return item;
  }
  function showError(message) {
    var old = root.querySelector('[data-checkout-error]');
    var notice = node('p', message, 'warning');
    notice.setAttribute('role', 'alert');
    notice.dataset.checkoutError = 'true';
    if (old) old.replaceWith(notice); else root.prepend(notice);
  }
  async function post(path, body) {
    var response = await fetch(apiBase + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || 'Could not load checkout details.');
    return data;
  }
  function openStripe(url) {
    if (typeof url !== 'string' || !url.startsWith('https://checkout.stripe.com/')) {
      throw new Error('Stripe did not return a valid secure checkout page.');
    }
    location.assign(url);
  }
  function makeQuote(quote) {
    var panel = node('section', undefined, 'card checkout-card');
    panel.append(node('h2', quote.status === 'accepted' ? 'Accepted quote' : 'Quote for review'));
    var list = node('ul', undefined, 'checkout-lines');
    quote.items.forEach(function (item) {
      var row = node('li');
      row.append(node('span', item.name || 'Project item'), node('strong', money((item.amount || 0) / 100)));
      list.append(row);
    });
    panel.append(list);
    var total = node('p', undefined, 'checkout-total');
    total.append(node('span', 'Quote total'), node('strong', money((quote.total || 0) / 100)));
    panel.append(total);
    if (quote.deposit > 0) {
      var deposit = node('p', 'The requested deposit is ' + money(quote.deposit / 100) + '. The remaining balance is invoiced at the agreed project stage.', 'small muted');
      panel.append(deposit);
    }
    panel.append(node('p', quote.status === 'accepted'
      ? 'This is the amount recorded in your accepted quote. Payment is only taken against an issued invoice.'
      : 'This quote is for review. No payment is due until the scope and amount are agreed and an invoice is issued.', 'small muted'));
    return panel;
  }
  function makeInvoice(invoice, stripeAvailable) {
    var panel = node('article', undefined, 'card checkout-invoice');
    var heading = node('div', undefined, 'checkout-invoice-heading');
    heading.append(node('h3', invoice.number), node('span', invoice.status, 'checkout-status'));
    panel.append(heading);
    panel.append(node('p', 'Invoice amount: ' + money(invoice.amount / 100), 'muted'));
    var due = Math.max(0, invoice.amount - (invoice.paid || 0));
    if (invoice.paid > 0 && due > 0) panel.append(node('p', 'Already paid: ' + money(invoice.paid / 100) + ' · Remaining: ' + money(due / 100), 'muted'));
    if (invoice.status === 'issued' && due > 0) {
      if (stripeAvailable) {
        panel.append(button('Pay ' + money(due / 100) + ' securely', async function () {
          var result = await post('/api/public/invoice/checkout', { token: token, invoiceId: invoice.id });
          openStripe(result.url);
        }));
      } else panel.append(node('p', 'Online checkout is not available right now. Use only the payment method shown on your invoice.', 'warning'));
    } else if (invoice.status === 'paid') {
      panel.append(node('p', 'This invoice is fully paid.', 'success'));
    } else if (invoice.status === 'refunded') {
      panel.append(node('p', 'This invoice is marked refunded. Contact Fox Digital if you need help.', 'muted'));
    } else panel.append(node('p', 'This invoice is not currently payable online.', 'muted'));
    panel.append(button('Download invoice', async function () {
      var result = await post('/api/public/invoice', { token: token, invoiceId: invoice.id });
      var url = URL.createObjectURL(new Blob([result.html], { type: 'text/html;charset=utf-8' }));
      var link = node('a', 'Download ' + invoice.number);
      link.href = url; link.download = invoice.number + '.html';
      document.body.append(link); link.click(); link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30_000);
    }, 'button button-secondary'));
    return panel;
  }
  async function render() {
    if (!token) {
      root.replaceChildren(node('p', 'Open this page using the private link from Fox Digital.', 'warning'));
      return;
    }
    try {
      var result = await post('/api/public/status', { token: token });
      root.replaceChildren();
      var stripeState = new URLSearchParams(location.search).get('stripe');
      if (stripeState === 'success') {
        root.append(node('p', 'Stripe returned you here. Your invoice will show as paid after Stripe confirms the payment; refresh in a moment if it still looks open.', 'success'));
      } else if (stripeState === 'cancelled') {
        root.append(node('p', 'Checkout was cancelled. No new payment was completed; your invoice remains available below.', 'warning'));
      }
      root.append(node('p', result.business, 'checkout-customer'));
      if (result.quote) root.append(makeQuote(result.quote));
      else root.append(node('p', 'Your quote is being prepared. There is no payment due yet.', 'card'));

      var invoices = result.invoices || [];
      root.append(node('h2', 'Invoices'));
      if (!invoices.length) root.append(node('p', 'No invoice is ready for payment yet. Once you approve the written quote and Fox Digital issues an invoice, it will appear here.', 'muted'));
      else invoices.forEach(function (invoice) { root.append(makeInvoice(invoice, result.stripeAvailable)); });

      if (result.siteCareAvailable && result.stripeAvailable) {
        var care = node('section', undefined, 'card checkout-card');
        care.append(node('h2', 'Monthly site care'), node('p', 'Your accepted quote includes the first month. After 30 days, the subscription renews at ' + money(result.siteCareAmount / 100) + ' per month until cancelled.', 'muted'));
        care.append(button('Set up monthly site care', async function () {
          var out = await post('/api/public/site-care-checkout', { token: token });
          openStripe(out.url);
        }));
        root.append(care);
      } else if (result.portalAvailable) {
        root.append(button('Manage site care billing', async function () {
          var out = await post('/api/public/stripe-portal', { token: token });
          if (typeof out.url !== 'string' || !out.url.startsWith('https://billing.stripe.com/')) throw new Error('Stripe did not return a valid billing page.');
          location.assign(out.url);
        }, 'button button-secondary'));
      }
      root.append(node('p', 'Your card details are entered on Stripe. Fox Digital does not receive or store card numbers.', 'small muted'));
    } catch (error) {
      root.replaceChildren(node('p', error.message || 'Could not load this private checkout link.', 'warning'));
    }
  }
  render();
})();
