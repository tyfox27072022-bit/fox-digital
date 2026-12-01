(function () {
  var form = document.getElementById('intake');
  var result = document.getElementById('result');
  function show(cls, text, link) {
    result.className = 'full ' + cls; result.textContent = text;
    if (link) { var a = document.createElement('a'); a.href = link; a.textContent = link; result.append(document.createElement('br'), a); }
  }
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!form.reportValidity()) return;
    var data = Object.fromEntries(new FormData(form));
    data.privacyAccepted = form.privacyAccepted.checked;
    var button = form.querySelector('button'); button.disabled = true;
    try {
      var res = await fetch(window.FOX_API + '/api/public/intake', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      var body = await res.json();
      if (!res.ok) throw new Error(body.error);
      form.reset();
      var link = body.token ? new URL('status.html#' + body.token, location.href).href : null;
      show('success', link ? 'Thank you. Your enquiry has arrived. Save this private status link:' : 'Thank you.', link);
    } catch (err) {
      show('error', err.message && err.message !== 'Failed to fetch' ? err.message : 'Could not send. Please try again shortly.');
    } finally { button.disabled = false; }
  });
})();
