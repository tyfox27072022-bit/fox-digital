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
    box.append(el('h2', 'Project'), el('p', d.project ? d.project.progress : 'Not started yet.'));
    if (d.project && d.project.preview) {
      box.append(el('h3', 'Website preview'));
      var frame = el('iframe'); frame.title = 'Your website preview'; frame.setAttribute('sandbox', ''); frame.referrerPolicy = 'no-referrer';
      var html = d.project.preview.html;
      var css = (d.project.preview.css || '').replace(/<\\/style/gi, '<\\\\/style');
      html = html.replace('<link rel="stylesheet" href="styles.css">', '<style>' + css + '</style>');
      frame.srcdoc = html; frame.style.width = '100%'; frame.style.minHeight = '420px'; frame.style.border = '1px solid #ccc'; frame.style.borderRadius = '8px';
      box.append(frame);
    }
    if (d.project && d.project.url && /^https:\/\//.test(d.project.url)) { var a = el('a', d.project.url); a.href = d.project.url; box.append(a); }
    if (d.project && d.project.preview) {
      box.append(el('h3', 'Request a revision'));
      var revision = el('textarea'); revision.required = true; revision.minLength = 20; revision.maxLength = 2000;
      revision.setAttribute('aria-label', 'Describe the changes you would like');
      revision.placeholder = 'Describe what you would like changed (20–2,000 characters).';
      revision.style.width = '100%'; revision.style.minHeight = '110px';
      var send = el('button', 'Send revision request'); send.type = 'button'; send.className = 'button';
      send.onclick = async function () {
        send.disabled = true;
        try {
          await post('/api/public/revision-request', { token: token, request: revision.value });
          revision.value = ''; box.append(el('p', 'Your revision request has been sent to the project team.'));
        } catch (e) { box.append(el('p', e.message || 'Could not send your request.')); }
        finally { send.disabled = false; }
      };
      box.append(revision, send);
      if (d.revisionRequests && d.revisionRequests.length) {
        box.append(el('h3', 'Previous revision requests'));
        d.revisionRequests.forEach(function (r) { box.append(el('p', new Date(r.created_at).toLocaleString('en-GB') + ' — ' + r.detail)); });
      }
    }
    if (d.invoices.length) {
      box.append(el('h2', 'Invoices'), table(d.invoices.map(function (i) {
        var b = el('button', 'Download ' + i.number); b.className = 'button';
        b.onclick = async function () {
          var out = await post('/api/public/invoice', { token: token, invoiceId: i.id });
          var link = el('a'); link.href = URL.createObjectURL(new Blob([out.html], { type: 'text/html' })); link.download = i.number + '.html'; document.body.append(link); link.click(); link.remove();
        };
        return [b, gbp(i.amount) + ' · ' + i.status];
      })));
    }
  }).catch(function (e) { box.textContent = e.message || 'Could not load your status.'; });
})();
