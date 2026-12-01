(function () {
  var root = document.getElementById('account');
  if (!root) return;
  var apiBase = window.FOX_API || '';
  var money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
  var fieldSequence = 0;

  function node(tag, attrs, children) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'className') el.className = attrs[key];
      else if (key === 'text') el.textContent = attrs[key];
      else if (key === 'htmlFor') el.htmlFor = attrs[key];
      else el.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) { if (child) el.append(child); });
    return el;
  }
  function text(tag, value, cls) { return node(tag, { text: value, className: cls || '' }); }
  async function request(path, body, method) {
    var response = await fetch(apiBase + path, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) { var error = new Error(data.error || 'Something went wrong. Please try again.'); error.status = response.status; throw error; }
    return data;
  }
  function button(label, onClick, cls) {
    var b = node('button', { type: 'button', className: cls || 'button', text: label });
    b.addEventListener('click', async function () {
      b.disabled = true;
      try { await onClick(); } catch (e) { showError(e.message); }
      finally { b.disabled = false; }
    });
    return b;
  }
  function showError(message) {
    var old = root.querySelector('[data-account-error]');
    var note = node('p', { className: 'warning', role: 'alert', 'data-account-error': 'true', text: message });
    if (old) old.replaceWith(note); else root.prepend(note);
  }
  function clearError() { root.querySelector('[data-account-error]')?.remove(); }
  function field(labelText, name, options) {
    options = options || {};
    var input = node('input', { id: 'account-' + name + '-' + (++fieldSequence), name: name, type: options.type || 'text', required: options.required === false ? false : true, autocomplete: options.autocomplete || 'off', maxlength: options.maxlength || '254' });
    var label = node('label', { htmlFor: input.id }, [text('span', labelText), input]);
    return label;
  }
  function form(title, fields, submitLabel, handler, note) {
    var box = node('section', { className: 'card account-box' });
    box.append(text('h2', title));
    if (note) box.append(text('p', note, 'muted'));
    var f = node('form', { className: 'account-form' });
    fields.forEach(function (item) { f.append(item); });
    var submit = node('button', { type: 'submit', className: 'button', text: submitLabel });
    f.append(submit);
    f.addEventListener('submit', async function (event) {
      event.preventDefault(); clearError();
      if (!f.reportValidity()) return;
      submit.disabled = true;
      var values = Object.fromEntries(new FormData(f));
      try { await handler(values); } catch (e) { showError(e.message); }
      finally { submit.disabled = false; }
    });
    box.append(f);
    return box;
  }
  function listSection(title, rows, empty, renderRow) {
    var section = node('section', { className: 'account-section' });
    section.append(text('h2', title));
    if (!rows.length) section.append(text('p', empty, 'muted'));
    else rows.forEach(function (row) { section.append(renderRow(row)); });
    return section;
  }
  function rowCard(title, detail, actions) {
    var card = node('article', { className: 'card account-row' });
    var copy = node('div'); copy.append(text('h3', title), text('p', detail, 'muted'));
    card.append(copy);
    if (actions?.length) { var area = node('div', { className: 'account-actions' }); actions.forEach(function (a) { area.append(a); }); card.append(area); }
    return card;
  }
  function date(value) {
    if (!value) return 'Date unavailable';
    var d = new Date(value);
    return Number.isNaN(d.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(d);
  }
  function submitForm(formEl, action, data) {
    var buttonEl = formEl.querySelector('button[type="submit"]');
    buttonEl.disabled = true;
    return request(action, data).finally(function () { buttonEl.disabled = false; });
  }

  function showAuth(message) {
    var intro = node('div', { className: 'account-auth-grid' });
    var login = form('Sign in', [field('Email address', 'email', { type: 'email', autocomplete: 'email' }), field('Password', 'password', { type: 'password', autocomplete: 'current-password', maxlength: '200' })], 'Sign in', async function (values) {
      await submitForm(login.querySelector('form'), '/api/customer/auth/login', values);
      await renderDashboard();
    }, 'Your login is protected by an HttpOnly session cookie.');
    var register = form('Create an account', [field('Email address', 'email', { type: 'email', autocomplete: 'email' }), field('Password (12 characters minimum)', 'password', { type: 'password', autocomplete: 'new-password', maxlength: '200' })], 'Send verification code', async function (values) {
      var started = await request('/api/customer/auth/register', values);
      renderVerify(started.challengeId, values.email);
    }, 'We’ll email you a one-time code to confirm your address.');
    intro.append(login, register);
    root.replaceChildren();
    if (message) root.append(text('p', message, 'success'));
    root.append(intro);
  }
  function renderVerify(challengeId, address) {
    var verify = form('Check your email', [field('Six-digit verification code', 'pin', { autocomplete: 'one-time-code', maxlength: '6' })], 'Verify and continue', async function (values) {
      await request('/api/customer/auth/verify', { challengeId: challengeId, pin: values.pin });
      await renderDashboard();
    }, 'We sent a code to ' + address + '. It expires in 15 minutes.');
    root.replaceChildren(verify);
  }
  async function invoiceHtml(id, number) {
    var result = await request('/api/customer/invoices/' + encodeURIComponent(id) + '/html', undefined, 'GET');
    var url = URL.createObjectURL(new Blob([result.html], { type: 'text/html;charset=utf-8' }));
    var link = node('a', { href: url, download: 'fox-digital-invoice-' + String(number || id).replace(/[^A-Za-z0-9_-]/g, '') + '.html' });
    document.body.append(link); link.click(); link.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 30_000);
  }
  async function payInvoice(id) {
    var result = await request('/api/customer/invoices/' + encodeURIComponent(id) + '/checkout', {});
    if (!result.url || !result.url.startsWith('https://checkout.stripe.com/')) throw new Error('Stripe did not return a valid payment page.');
    location.assign(result.url);
  }
  async function manageSubscription(id) {
    var result = await request('/api/customer/subscriptions/' + encodeURIComponent(id) + '/portal', {});
    if (!result.url || !result.url.startsWith('https://billing.stripe.com/')) throw new Error('Stripe did not return a valid billing portal.');
    location.assign(result.url);
  }
  function orderForm() {
    var box = node('section', { className: 'card account-box' });
    box.append(text('h2', 'Request another service'), text('p', 'Tell us what you need and we’ll add it to your account for follow-up.', 'muted'));
    var f = node('form', { className: 'account-form account-order-form' });
    var business = field('Business name', 'businessName', { autocomplete: 'organization', maxlength: '100' });
    var service = node('select', { name: 'serviceType', id: 'account-serviceType', required: true });
    [['website','Website'],['landing','Landing page'],['discord','Discord setup'],['automation','Automation'],['maintenance','Monthly care'],['other','Something else']].forEach(function (option) { service.append(node('option', { value: option[0], text: option[1] })); });
    var serviceLabel = node('label', { htmlFor: service.id }, [text('span', 'Service'), service]);
    var goals = node('textarea', { id: 'account-goals', name: 'goals', required: true, maxlength: '2000', rows: '4' });
    var goalsLabel = node('label', { htmlFor: goals.id }, [text('span', 'What would you like us to do?'), goals]);
    var pagesInput = node('input', { id: 'account-pages', name: 'pages', maxlength: '500' });
    var pagesLabel = node('label', { htmlFor: pagesInput.id }, [text('span', 'Pages or features'), pagesInput]);
    var budget = node('select', { name: 'budget', id: 'account-budget' });
    [['unsure','Not sure'],['under-100','Under £100'],['100-200','£100–£200'],['200-350','£200–£350'],['350-plus','£350 or more']].forEach(function (o) { budget.append(node('option', { value:o[0], text:o[1] })); });
    var budgetLabel = node('label', { htmlFor: budget.id }, [text('span', 'Budget'), budget]);
    var check = node('input', { type: 'checkbox', name: 'privacyAccepted', required: true });
    var consent = node('label', { className: 'check account-consent' }, [check, text('span', 'I have read the privacy notice and terms.')]);
    var trap = node('input', { name: 'website_url', tabindex: '-1', autocomplete: 'off', className: 'trap' });
    f.append(business, serviceLabel, goalsLabel, pagesLabel, budgetLabel, consent, trap, node('button', { type: 'submit', className: 'button', text: 'Send order request' }));
    f.addEventListener('submit', async function (event) {
      event.preventDefault(); clearError(); if (!f.reportValidity()) return;
      var submit = f.querySelector('button'); submit.disabled = true;
      var data = Object.fromEntries(new FormData(f)); data.privacyAccepted = check.checked;
      try {
        var result = await request('/api/customer/orders', data);
        var link = node('a', { href: result.statusUrl, text: 'Open the private order status page' });
        box.append(node('p', { className: 'success', role: 'status' }, [text('span', 'Your request is in. Save this link: '), link]));
        f.reset();
      } catch (e) { showError(e.message); } finally { submit.disabled = false; }
    });
    box.append(f); return box;
  }
  async function renderDashboard() {
    clearError();
    root.replaceChildren(text('p', 'Loading your account…', 'muted'));
    try {
      var result = await request('/api/customer/dashboard', undefined, 'GET');
      var page = node('div', { className: 'account-dashboard' });
      var welcome = node('div', { className: 'account-welcome card' });
      welcome.append(node('div', {}, [text('p', 'Signed in as ' + result.account.email, 'muted'), text('p', 'Invoices and subscriptions are managed through secure Stripe pages.', 'small')]));
      welcome.append(button('Sign out', async function () { await request('/api/customer/auth/logout', {}); showAuth(); }, 'button button-secondary'));
      page.append(welcome);
      page.append(listSection('Your orders', result.orders, 'No orders yet. Use the request form below to get started.', function (order) {
        return rowCard(order.business_name, order.service_type + ' · ' + (order.stage || 'new') + ' · ' + date(order.created_at));
      }));
      page.append(listSection('Invoices', result.invoices, 'No invoices are attached to this account yet.', function (invoice) {
        var actions = [button('Download invoice', function () { return invoiceHtml(invoice.id, invoice.number); }, 'button button-secondary')];
        if (invoice.status === 'issued' && invoice.amount > invoice.paid) actions.push(button('Pay securely', function () { return payInvoice(invoice.id); }));
        return rowCard(invoice.number + ' · ' + money(invoice.amount / 100), (invoice.project_title || invoice.business_name || 'Fox Digital work') + ' · ' + invoice.status + ' · ' + date(invoice.created_at), actions);
      }));
      page.append(listSection('Subscriptions', result.subscriptions, 'No monthly subscriptions are attached to this account yet.', function (subscription) {
        var actions = ['active','trialing','past_due'].includes(subscription.status) ? [button('Manage billing', function () { return manageSubscription(subscription.stripe_subscription_id); })] : [];
        return rowCard(subscription.project_title || subscription.business_name || 'Site care', money(subscription.monthly_amount / 100) + ' per month · ' + subscription.status, actions);
      }));
      page.append(orderForm());
      page.append(form('Change password', [field('Current password', 'current', { type: 'password', autocomplete: 'current-password', maxlength: '200' }), field('New password (12 characters minimum)', 'next', { type: 'password', autocomplete: 'new-password', maxlength: '200' })], 'Change password', async function (values) {
        await request('/api/customer/auth/password', values);
        showAuth('Password changed. Please sign in again with your new password.');
      }, 'For security, changing your password ends all of your active account sessions.'));
      root.replaceChildren(page);
    } catch (e) {
      if (e.status === 401) { showAuth(); return; }
      root.replaceChildren(); showError(e.message);
    }
  }
  request('/api/customer/auth/session', undefined, 'GET').then(renderDashboard).catch(function (e) {
    if (e.status === 401) showAuth(); else showError(e.message);
  });
})();
