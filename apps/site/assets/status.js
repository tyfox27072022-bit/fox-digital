// The token stays in the URL fragment, so it is not sent to the web server logs.
(function () {
  var box = document.getElementById('status');
  var token = location.hash.slice(1);
  var gbp = function (p) { return '£' + (p / 100).toFixed(2); };
  function el(tag, text) { var e = document.createElement(tag); if (text != null) e.textContent = text; return e; }
  async function post(path, body) {
    var res = await fetch(window.FOX_API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    var data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }
  function table(rows) { var t = el('table'); rows.forEach(function (r) { var tr = el('tr'); r.forEach(function (c) { var td = el('td'); td.append(c); tr.append(td); }); t.append(tr); }); return t; }
  addEventListener('hashchange', function () { location.reload(); });
  if (!token) { box.textContent = 'Open this page using the private link you were given.'; return; }
  post('/api/public/status', { token: token }).then(function (d) {
    box.replaceChildren(el('h2', d.business), el('p', 'Enquiry received ' + new Date(d.received).toLocaleDateString('en-GB')));
    box.append(el('h2', 'Quote'));
    if (d.quote) box.append(table(d.quote.items.map(function (i) { return [i.name, gbp(i.amount)]; }).concat([['Total', gbp(d.quote.total)], ['Deposit', gbp(d.quote.deposit)], ['Status', d.quote.status]])));
    else box.append(el('p', 'Your quote is being reviewed.'));
    if (d.quote || d.invoices.length) {
      var checkout = el('a', 'Review quote and payments');
      checkout.className = 'button'; checkout.href = 'checkout.html#' + encodeURIComponent(token);
      box.append(checkout);
    }
    box.append(el('h2', 'Project'), el('p', d.project ? d.project.progress : 'Not started yet.'));
    if (d.project && d.project.url && /^https:\/\//.test(d.project.url)) { var a = el('a', d.project.url); a.href = d.project.url; box.append(a); }
    if (d.siteCareAvailable && d.stripeAvailable) {
      box.append(el('h2', 'Monthly site care'), el('p', 'Your accepted quote includes site care at ' + gbp(d.siteCareAmount) + ' per month. The first month is included in the project quote; the first subscription payment is due after 30 days.'));
      var start = el('button', 'Start site care securely'); start.className = 'button';
      start.onclick = async function () { start.disabled = true; try { var out = await post('/api/public/site-care-checkout', { token: token }); location.assign(out.url); } catch (e) { box.append(el('p', e.message || 'Could not start site care.')); start.disabled = false; } };
      box.append(start);
    }
    if (d.portalAvailable && d.stripeAvailable) {
      var manage = el('button', 'Manage monthly site care'); manage.className = 'button ghost';
      manage.onclick = async function () { manage.disabled = true; try { var out = await post('/api/public/stripe-portal', { token: token }); location.assign(out.url); } catch (e) { box.append(el('p', e.message || 'Could not open billing settings.')); manage.disabled = false; } };
      box.append(manage);
    }
    if (d.invoices.length) {
      box.append(el('h2', 'Invoices'), table(d.invoices.map(function (i) {
        var b = el('button', 'Download ' + i.number); b.className = 'button';
        b.onclick = async function () {
          var out = await post('/api/public/invoice', { token: token, invoiceId: i.id });
          var link = el('a'); link.href = URL.createObjectURL(new Blob([out.html], { type: 'text/html' })); link.download = i.number + '.html'; document.body.append(link); link.click(); link.remove();
        };
        var cells = [b, gbp(i.amount) + ' · ' + i.status];
        if (i.status === 'issued' && i.amount > i.paid) { var pay = el('a', 'Pay securely'); pay.href = 'checkout.html#' + encodeURIComponent(token); cells.push(pay); }
        return cells;
      })));
    }
  }).catch(function (e) { box.textContent = e.message || 'Could not load your status.'; });
})();
