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
      var css = (d.project.preview.css || '').replace(/<\/style/gi, '<\\/style');
      var show = function (html) {
        // Page links are switched with the buttons above; inside the sandbox they would leave the preview.
        frame.srcdoc = html.replace('<link rel="stylesheet" href="styles.css">', function () { return '<style>' + css + '</style>'; })
          .replace(/href="[^"#:]+\.html"/g, 'href="#"');
      };
      var pages = d.project.preview.pages || [{ path: 'index.html', html: d.project.preview.html }];
      pages.sort(function (a, b) { return (b.path === 'index.html') - (a.path === 'index.html'); });
      if (pages.length > 1) {
        var bar = el('p');
        pages.forEach(function (p) {
          var b = el('button', p.path === 'index.html' ? 'Home' : p.path.replace(/\.html$/, '').replace(/-/g, ' '));
          b.type = 'button'; b.className = 'button'; b.style.margin = '0 .5rem .5rem 0';
          b.onclick = function () { show(p.html); };
          bar.append(b);
        });
        box.append(bar);
      }
      show(d.project.preview.html);
      frame.style.width = '100%'; frame.style.minHeight = '420px'; frame.style.border = '1px solid #ccc'; frame.style.borderRadius = '8px';
      box.append(frame);
    }
    if (d.project && d.project.preview && d.project.preview.approvedAt) {
      box.append(el('p', 'You approved this version on ' + new Date(d.project.preview.approvedAt).toLocaleDateString('en-GB') + '.'));
    }
    if (d.project && d.project.preview && d.project.preview.canApprove) {
      var approve = el('button', 'Approve this version'); approve.type = 'button'; approve.className = 'button';
      approve.onclick = async function () {
        if (!confirm('Approve this version of your website for delivery?')) return;
        approve.disabled = true;
        try { await post('/api/public/approve', { token: token, version: d.project.preview.version, confirm: true }); location.reload(); }
        catch (e) { approve.disabled = false; box.append(el('p', e.message || 'Could not record your approval.')); }
      };
      box.append(el('p', 'Happy with it? Approve it so we can deliver. If not, ask for changes below.'), approve);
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
    var help = el('textarea'); help.maxLength = 2000; help.setAttribute('aria-label', 'Your message to Fox Digital'); help.placeholder = 'Question or problem? Do not include passwords or card details.';
    var ask = el('button', 'Send message'); ask.type = 'button'; ask.className = 'button';
    var note = el('p'); note.setAttribute('role', 'status');
    ask.onclick = async function () {
      ask.disabled = true;
      try { await post('/api/public/support', { token: token, message: help.value }); help.value = ''; note.textContent = 'Sent. We will reply by email.'; }
      catch (e) { note.textContent = e.message || 'Could not send your message.'; }
      finally { ask.disabled = false; }
    };
    box.append(el('h2', 'Support'), help, ask, note);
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
