// Owner dashboard. All data is inserted as text nodes (never innerHTML), so lead input cannot inject markup.
const API = (window.FOX_API || '').replace(/\/$/, '');
const root = document.getElementById('app');
// Existing bearer tokens are accepted only for a seamless migration; new sessions use an HttpOnly cookie.
let memoryToken = null;
const store = {
  get: () => { try { return localStorage.getItem('fox_token') || memoryToken; } catch { return memoryToken; } },
  set: (v) => { memoryToken = v; try { v ? localStorage.setItem('fox_token', v) : localStorage.removeItem('fox_token'); } catch {} },
};

async function api(path, body) {
  const res = await fetch(API + path, { credentials: 'same-origin', method: body === undefined ? 'GET' : 'POST', headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(store.get() && { Authorization: `Bearer ${store.get()}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && store.get() && !path.startsWith('/api/auth/')) { store.set(null); render(); }
  if (!res.ok) { const error = new Error(data.error || `Request failed (${res.status})`); error.status = res.status; throw error; }
  if (store.get() && !path.startsWith('/api/auth/')) store.set(null); // the Worker has migrated this legacy bearer session to an HttpOnly cookie
  return data;
}

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}
const money = (p) => '£' + ((p || 0) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 });
const toPence = (v) => Math.round(Number(String(v).replace(/[£,\s]/g, '')) * 100);
const when = (s) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '–');
const pill = (s) => h('span', { class: 'pill ' + (/ not /.test(s) ? 'warn' : /paid|accepted|delivered|approved|ready|done|won|posted/.test(s) ? 'good' : /fail|reject|void|lost/.test(s) ? 'bad' : /pending|draft|issued/.test(s) ? 'warn' : '') }, String(s ?? '–').replace(/_/g, ' '));

let toastTimer;
let googleReadResults = null;
function toast(msg, error) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show' + (error ? ' error' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = ''), error ? 7000 : 3500);
}
// Button that runs an async action, reports errors and refreshes the page.
const act = (label, fn, { cls = '', done, refresh = true } = {}) => h('button', { class: cls, type: 'button', onclick: async (e) => {
  const b = e.currentTarget; b.disabled = true;
  try { const out = await fn(); if (out !== false) { if (done) toast(done); if (refresh) await render(); } }
  catch (err) { toast(err.message, true); }
  finally { b.disabled = false; }
} }, label);

// Long tables get a search box and 25 rows per page.
function table(cols, rows, empty = 'Nothing here yet.') {
  if (!rows.length) return h('p', { class: 'muted' }, empty);
  const trs = rows.map((r) => h('tr', {}, cols.map((c) => h('td', {}, c[1](r)))));
  const body = h('tbody', {}, trs);
  const grid = h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c[0])))), body));
  if (rows.length <= 10) return grid;
  let page = 0, found = trs;
  const count = h('span', { class: 'muted' });
  const show = () => {
    const pages = Math.max(1, Math.ceil(found.length / 25));
    page = Math.min(Math.max(page, 0), pages - 1);
    body.replaceChildren(...found.slice(page * 25, page * 25 + 25));
    count.textContent = `${found.length} found · page ${page + 1} of ${pages}`;
  };
  const search = h('input', { type: 'search', placeholder: 'Search or filter', 'aria-label': 'Search this table', oninput: () => { const term = search.value.trim().toLowerCase(); found = trs.filter((tr) => tr.textContent.toLowerCase().includes(term)); page = 0; show(); } });
  const step = (label, by) => h('button', { class: 'ghost', type: 'button', onclick: () => { page += by; show(); } }, label);
  show();
  return h('div', {}, search, grid, h('div', { class: 'row' }, step('Previous', -1), step('Next', 1), count));
}
// Reads up to 1,000 rows, 100 at a time.
const list = async (name) => {
  const out = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const { rows } = await api(`/api/list/${name}?offset=${offset}`);
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
};

function field(label, name, { type = 'text', value = '', options, required } = {}) {
  let input;
  if (type === 'textarea') input = h('textarea', { name, required }, value);
  else if (options) input = h('select', { name }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  else input = h('input', { name, type, value, required, autocomplete: type === 'password' ? 'current-password' : 'off' });
  return h('label', {}, label, input);
}
function form(fields, submit, onSubmit) {
  const btn = h('button', { type: 'submit' }, submit);
  return h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(e.target))); } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  } }, fields, btn);
}

// ---------- ZIP download (store only, no library) ----------
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const bytes = (...v) => { const out = []; for (const [n, len] of v) for (let i = 0; i < len; i++) out.push((n >>> (8 * i)) & 255); return new Uint8Array(out); };
  for (const f of files) {
    const name = enc.encode(f.path), data = enc.encode(f.content), crc = crc32(data);
    const common = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x21, 2], [crc, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    parts.push(bytes([0x04034b50, 4], ...common), name, data);
    central.push(bytes([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  return new Blob([...parts, ...central, bytes([0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2])], { type: 'application/zip' });
}
function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
const copy = async (t) => { await navigator.clipboard.writeText(t); toast('Copied'); };

// ---------- pages ----------
async function runCycle() {
  const { steps } = await api('/api/cycle/steps');
  const results = [];
  for (const s of steps) { toast(`Running: ${s.replace('_', ' ')}…`); results.push(await api(`/api/cycle/${s}`, {})); }
  const bad = results.filter((r) => r.status !== 'done');
  toast(bad.length ? `Cycle finished. ${bad.length} step(s) skipped or failed: ${bad[0].summary}` : 'Full business cycle finished', bad.length > 0);
}

const stat = (label, value) => h('div', { class: 'card' }, h('span', { class: 'muted' }, label), h('b', {}, String(value)));
const SCHEDULED_AGENT_CODES = new Set(['sales', 'runner', 'builder', 'qa', 'finance', 'support', 'marketing', 'ads']);
const PROJECT_TYPE_GATES = new Set(['website', 'discord']);
const AGENT_PURPOSES = { sales: 'Scores leads and drafts proposals', runner: 'Creates draft projects from hot leads', builder: 'Builds project deliverables', qa: 'Checks deliverables and requests handover approval', finance: 'Drafts invoices and reports finance', support: 'Drafts replies for owner review', marketing: 'Drafts organic content', ads: 'Drafts advertising copy', website: 'Controls automatic website builds', discord: 'Controls automatic Discord builds' };
const agentTable = (agents, toggles) => table([['Agent', (a) => a.name], ['Purpose', (a) => AGENT_PURPOSES[a.code] || 'Unassigned'], ['Mode', (a) => SCHEDULED_AGENT_CODES.has(a.code) ? 'Scheduled specialist' : PROJECT_TYPE_GATES.has(a.code) ? 'Project-type gate' : 'Unassigned'], ['Status', (a) => pill(a.enabled ? 'on' : 'off')], ['Last run', (a) => when(a.last_run_at)], ['Last result', (a) => a.last_result || '–'],
  ...(toggles ? [['', (a) => act(a.enabled ? 'Disable' : 'Enable', () => api(`/api/agents/${a.code}`, { enabled: !a.enabled }), { cls: 'ghost' })]] : [])], agents);

async function overview(o) {
  const f = o.finance;
  return [h('div', { class: 'row' }, act('Run full business cycle', runCycle)),
    h('h3', {}, 'Business'), h('div', { class: 'cards' }, stat('Revenue received', money(f.revenue)), stat('This month (target £500–£1,000)', money(f.revenue_month)), stat('Outstanding', money(f.outstanding)), stat('Customers', f.customers), stat('Leads', f.leads), stat('Open projects', f.open_projects), stat('Open invoices', f.open_invoices), stat('Pending approvals', f.pending_approvals)),
    h('h3', {}, 'Agent status'), agentTable(o.agents)];
}

const SERVICE_OPTIONS = [['website', 'Website'], ['landing', 'Landing page'], ['discord', 'Discord'], ['automation', 'Automation'], ['maintenance', 'Maintenance'], ['other', 'Other']];
const leadTable = (rows) => table([['Business', (l) => h('a', { class: 'button', href: `#lead/${l.id}` }, l.business_name)], ['Service', (l) => l.service_type], ['Score', (l) => l.score ?? '–'], ['Stage', (l) => pill(l.stage)], ['Source', (l) => l.source], ['Received', (l) => when(l.created_at)]], rows, 'No leads yet. Share your enquiry form, or add a real prospect below.');

async function leads() {
  return [leadTable(await list('leads')),
    h('h3', {}, 'Add a prospect you found'),
    h('p', { class: 'muted' }, 'Only add real businesses. Check UK marketing rules (PECR and UK GDPR) before contacting anyone who has not asked you to.'),
    form([field('Business name', 'businessName', { required: true }), field('Contact name', 'contactName'), field('Email', 'email', { type: 'email' }), field('Service', 'serviceType', { options: SERVICE_OPTIONS }), field('What they need', 'goals', { type: 'textarea' }), field('Pages (comma separated)', 'pages')], 'Add lead',
      async (v) => { const { id } = await api('/api/leads', v); location.hash = `lead/${id}`; })];
}

async function leadPage(o, id) {
  const { lead, quotes, interactions, project } = await api(`/api/leads/${id}`);
  const linkBox = h('div');
  const openQuote = (q) => ['draft', 'sent'].includes(q.status);
  return [h('p', {}, h('a', { class: 'muted', href: '#leads' }, '← All leads')),
    h('div', { class: 'card' }, h('h3', {}, lead.business_name), h('p', {}, `${lead.contact_name || ''} ${lead.email || ''}`), h('div', { class: 'row' }, pill(lead.stage), pill(lead.service_type), pill(`score ${lead.score ?? 'not scored'}`)),
      table([['Field', (r) => r[0]], ['Answer', (r) => r[1] || '–']], Object.entries(lead.intake))),
    h('h3', {}, 'Quotes'), table([['Items', (q) => q.items.map((i) => `${i.name} ${money(i.amount)}`).join(', ')], ['Total', (q) => money(q.total)], ['Deposit', (q) => money(q.deposit)], ['Status', (q) => pill(q.status)], ['', (q) => openQuote(q) && h('div', { class: 'row' },
      act('Request send', () => api(`/api/quotes/${q.id}/send`, {}), { done: 'Added to Approvals' }),
      act('Client agreed', async () => { if (!confirm('Has the client agreed to this quote in writing?')) return false; await api(`/api/quotes/${q.id}/accept`, { type: project?.type }); }, { cls: 'ghost', done: 'Added to Approvals' }))]], quotes, 'No quote yet.'),
    !lead.customer_id && h('div', { class: 'row' }, act('Re-run auto-quote', () => api(`/api/leads/${id}/quote`, {}), { cls: 'ghost' })),
    !lead.customer_id && h('details', {}, h('summary', {}, 'Set a price by hand'), form([field('Service', 'code', { options: o.services.map((s) => [s.code, `${s.name} (${money(s.min)}–${money(s.max)})`]) }), field('Price in £', 'amount', { required: true })], 'Replace quote', async (v) => { await api(`/api/leads/${id}/quote`, { items: [{ code: v.code, amount: toPence(v.amount) }] }); await render(); })),
    h('h3', {}, 'Proposal text'), h('pre', {}, lead.proposal || 'Run the Research step to draft one.'), lead.proposal && act('Copy', () => copy(lead.proposal), { refresh: false, cls: 'ghost' }),
    act('Export this person\'s data', async () => download(new Blob([JSON.stringify(await api(`/api/leads/${id}/export`), null, 2)], { type: 'application/json' }), `export-${id.slice(0, 8)}.json`), { refresh: false, cls: 'ghost' }),
    h('h3', {}, 'Project and status link'), h('div', { class: 'row' },
      project ? h('a', { class: 'button', href: `#project/${project.id}` }, `Open ${project.type} project`) : act('Create project', () => api(`/api/leads/${id}/project`, { type: 'website' })),
      act('New client status link', async () => { if (!confirm('This replaces any earlier link for this client. Continue?')) return false; const { token } = await api(`/api/leads/${id}/status-link`, {}); const url = `${(o.settings.site_url || location.origin).replace(/\/$/, '')}/status.html#${token}`; linkBox.replaceChildren(h('pre', {}, url)); }, { refresh: false, cls: 'ghost' })), linkBox,
    h('h3', {}, 'History'), table([['When', (i) => when(i.created_at)], ['Type', (i) => i.kind], ['Detail', (i) => i.detail]], interactions),
    form([field('Add a note', 'note', { type: 'textarea', required: true })], 'Save note', async (v) => { await api(`/api/leads/${id}/note`, v); await render(); }),
    h('details', {}, h('summary', {}, 'Contract terms and data erasure'),
      form([field('Contract summary to approve', 'summary', { type: 'textarea', required: true })], 'Request approval', async (v) => { await api(`/api/leads/${id}/contract`, v); toast('Added to Approvals'); }),
      h('div', { class: 'row' }, act('Mark lost', () => api(`/api/leads/${id}/stage`, { stage: 'lost' }), { cls: 'ghost' }), act('Erase this lead', async () => { if (!confirm('Permanently erase this lead and its messages?')) return false; await api(`/api/leads/${id}/delete`, {}); location.hash = 'leads'; }, { cls: 'danger' })))];
}

async function pipeline() {
  const rows = await list('leads');
  return ['new', 'qualified', 'quoted', 'won', 'lost'].map((s) => { const r = rows.filter((x) => x.stage === s); return [h('h3', {}, `${s[0].toUpperCase() + s.slice(1)} (${r.length})`), r.length ? leadTable(r) : h('p', { class: 'muted' }, 'None')]; });
}
const customers = async () => table([['Business', (c) => h('a', { class: 'button', href: `#lead/${c.lead_id}` }, c.business_name)], ['Contact', (c) => c.contact_name || '–'], ['Email', (c) => c.email || '–'], ['Since', (c) => when(c.created_at)]], await list('customers'), 'Customers appear after you approve an accepted quote.');

const projectTable = (rows) => table([['Project', (p) => h('a', { class: 'button', href: `#project/${p.id}` }, p.title)], ['Type', (p) => p.type], ['Status', (p) => pill(p.status)], ['Customer accepted', (p) => (p.customer_id ? 'Yes' : 'Not yet')], ['Priority', (p) => p.priority || 'normal'], ['Due', (p) => p.due_date || '–'], ['Next action', (p) => p.next_action || '–'], ['Updated', (p) => when(p.updated_at)]], rows, 'No projects yet.');
const projects = async () => projectTable(await list('projects'));
const websitePage = async () => [h('p', { class: 'muted' }, 'Build, check and download website projects. Fully paid, delivered websites can be published on Fox Digital free-tier hosting.'), projectTable((await list('projects')).filter((p) => p.type === 'website'))];
const hostingPage = async (o) => {
  const rows = await list('hosted_sites');
  const subscriptions = await list('hosting_subscriptions');
  const plans = o.hostingPlans || [];
  return [
    h('p', { class: 'muted' }, 'Customer hosting subscriptions are billed monthly through Stripe. New websites stay private until the customer selects a plan and completes the first payment. Existing free sites are grandfathered. Failed renewals receive a 7-day grace period before hosting is disabled.'),
    h('div', { class: 'cards' }, plans.map((p) => stat(p.name, money(p.monthly) + '/month'))),
    table([
      ['Business', (s) => s.business_name + ' · ' + s.email],
      ['Website', (s) => s.plan_code === 'pending' ? 'Awaiting first hosting payment' : h('a', { href: '/hosted/' + s.slug + '/', target: '_blank', rel: 'noopener' }, s.slug)],
      ['Plan', (s) => pill(s.plan_code)],
      ['Billing', (s) => pill(s.subscription_status || (s.plan_code === 'free' ? 'grandfathered free' : 'awaiting plan'))],
      ['Domain', (s) => s.custom_domain ? s.custom_domain + ' · ' + s.custom_domain_status : 'Fox Digital subdomain'],
      ['Status', (s) => pill(s.status)],
      ['Actions', (s) => h('div', { class: 'row' },
        act('Copy customer link', async () => { const r = await api('/api/hosting/' + s.id + '/access-link', {}); copy(r.url); toast('Private customer hosting link copied. Send it to ' + s.email + '.'); return false; }, { refresh: false, cls: 'ghost' }),
        ['business','premium'].includes(s.plan_code) && act('Set / change domain', async () => { const domain = prompt('Customer hostname (for example www.example.co.uk)', s.custom_domain || ''); if (!domain) return false; const r = await api('/api/hosting/' + s.id + '/domain', { domain }); toast(r.instructions); }, { cls: 'ghost', done: 'Domain request saved' }),
        s.custom_domain_status === 'pending' && act('Activate domain', async () => { if (!confirm('Only continue after this hostname has been attached to the fox-digital Worker in Cloudflare and its certificate is active.')) return false; await api('/api/hosting/' + s.id + '/domain/activate', { confirm: true }); }, { done: 'Domain activated' }),
        s.custom_domain && act('Remove domain', async () => { if (!confirm('Remove the custom domain mapping from this website?')) return false; await api('/api/hosting/' + s.id + '/domain/remove', {}); }, { cls: 'ghost', done: 'Domain removed' }),
        act(s.status === 'active' ? 'Suspend' : 'Restore', () => api('/api/hosting/' + s.id + '/status', { status: s.status === 'active' ? 'suspended' : 'active' }), { cls: 'ghost' })
      )]
    ], rows, 'No hosted websites yet. Complete a website project and set up hosting from its project page.'),
    h('h3', {}, 'Subscription renewals and payment status'),
    table([['Customer', (s) => s.business_name + ' · ' + s.email], ['Plan', (s) => pill(s.plan_code)], ['Billing status', (s) => pill(s.status)], ['Next renewal / period end', (s) => when(s.current_period_end)], ['Grace period ends', (s) => s.grace_until ? when(s.grace_until) : '–'], ['Cancel at period end', (s) => s.cancel_at_period_end ? 'Yes' : 'No']], subscriptions, 'No hosting subscriptions yet.')
  ];
};
const discordPage = async (o) => [h('p', {}, o.discordBot ? 'Bot token is configured. Live setup is available inside an accepted Discord project.' : 'No bot token configured: plans only. See docs/DISCORD.md.'), projectTable((await list('projects')).filter((p) => p.type === 'discord'))];

async function projectPage(o, id) {
  const { project: p, files, hosting, discordLive, versions = [], signedOff } = await api(`/api/projects/${id}`);
  const report = p.qa_report && JSON.parse(p.qa_report);
  const index = files.find((f) => f.path === 'index.html');
  const css = files.find((f) => f.path === 'styles.css')?.content || '';
  const locked = p.status === 'delivered';
  return [h('p', {}, h('a', { class: 'muted', href: '#projects' }, '← All projects'), ' · ', h('a', { class: 'muted', href: `#lead/${p.lead_id}` }, 'Lead')),
    h('div', { class: 'row' }, h('strong', {}, p.title), pill(p.status), !p.customer_id && pill('customer not accepted'), p.type === 'website' && signedOff && pill('customer approved')),
    h('p', { class: 'row' }, !locked && act(files.length ? 'Rebuild (overwrites edits)' : 'Build deliverables', async () => { const confirmOverwrite = files.length > 0; if (confirmOverwrite && !confirm('Rebuild and overwrite your edits? This replaces the current generated files.')) return false; await api(`/api/projects/${id}/build`, { confirmOverwrite }); }),
      !locked && files.length > 0 && act('Run QA', () => api(`/api/projects/${id}/qa`, {})),
      files.length > 0 && act('Download ZIP', () => download(zip(files), `${p.title.replace(/[^a-z0-9]+/gi, '-')}.zip`), { refresh: false, cls: 'ghost' }),
      locked && act('Draft final invoice again', () => api(`/api/projects/${id}/invoice`, { kind: 'final' }), { cls: 'ghost' }),
      p.status === 'delivered' && hosting && hosting.plan_code !== 'pending' && h('a', { class: 'button ghost', href: `/hosted/${hosting.slug}/`, target: '_blank', rel: 'noopener' }, 'Open hosted website'),
      p.status === 'delivered' && hosting && hosting.plan_code === 'pending' && h('span', { class: 'muted' }, 'Awaiting customer hosting plan payment'),
      p.status === 'delivered' && !hosting && act('Set up customer hosting', async () => { if (!confirm('Set up this fully paid website and create a private customer link? The site will go live after the customer chooses a monthly hosting plan.')) return false; const r = await api(`/api/projects/${id}/host`, { confirm: true }); copy(r.customerUrl); toast('Hosting set up. Private customer link copied.'); }, { refresh: false, done: 'Hosting link created' })),
    report && h('div', { class: 'card' }, h('strong', {}, report.passed ? 'QA passed' : 'QA failed'), [...report.errors.map((e) => h('p', {}, pill('failed'), ' ', e)), ...report.warnings.map((w) => h('p', {}, pill('pending'), ' ', w))]),
    index && [h('h3', {}, 'Preview'), h('iframe', { sandbox: '', title: 'Website preview', srcdoc: index.content.replace('<link rel="stylesheet" href="styles.css">', () => `<style>${css}</style>`) })],
    p.type === 'discord' && discordLive && !locked && [h('h3', {}, 'Live Discord setup'), form([field('Server (guild) ID', 'guildId', { value: p.guild_id || '', required: true }), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'confirm', required: true }), 'The server owner has authorised these changes')], 'Create roles and channels', async (v) => { const r = await api(`/api/projects/${id}/provision`, { guildId: v.guildId.trim(), confirm: v.confirm === 'on' }); toast(`Created ${r.created.length}. Remaining ${r.remaining}.`); })],
    h('details', {}, h('summary', {}, 'Plan: priority, due date, next action'), form([field('Priority', 'priority', { options: [['low', 'Low'], ['normal', 'Normal'], ['high', 'High']], value: p.priority || 'normal' }), field('Due date', 'dueDate', { type: 'date', value: p.due_date || '' }), field('Next action', 'nextAction', { value: p.next_action || '' })], 'Save plan', async (v) => { await api(`/api/projects/${id}/plan`, v); toast('Saved'); await render(); })),
    p.type === 'website' && !locked && files.length > 0 && h('details', {}, h('summary', {}, 'Client payment button'), h('p', { class: 'muted' }, 'Paste a payment link from the client\'s own Stripe or PayPal. Money goes straight to them. Leave empty to remove the button.'), form([field('Payment link', 'url', { type: 'url' }), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'confirm' }), 'This link belongs to the client')], 'Save button', async (v) => { await api(`/api/projects/${id}/payment-link`, { url: v.url.trim(), confirm: v.confirm === 'on' }); toast('Saved. Run QA again.'); await render(); })),
    !locked && versions.length > 0 && h('details', {}, h('summary', {}, `Earlier versions (${versions.length})`), versions.map((v) => h('div', { class: 'row' }, h('span', {}, `${when(v.created_at)} · ${v.reason}`), act('Restore', async () => { if (!confirm('Replace the current files with this version? The current files are saved first.')) return false; await api(`/api/projects/${id}/restore`, { versionId: v.id, confirm: true }); }, { cls: 'ghost', done: 'Restored. Run QA again.' })))),
    h('h3', {}, 'Files'), files.map((f) => { const area = h('textarea', { class: 'code', 'aria-label': f.path, readonly: locked }, f.content); return h('details', {}, h('summary', {}, f.path), area, h('div', { class: 'row' }, !locked && act('Save file', () => api(`/api/projects/${id}/file`, { path: f.path, content: area.value }), { done: 'Saved. Run QA again.' }), act('Copy', () => copy(area.value), { refresh: false, cls: 'ghost' }))); })];
}

async function marketing() {
  const data = await api('/api/marketing/overview');
  const providers = data.platforms.map((p) => [p.id, p.name]);
  const campaignOptions = [['', 'No campaign'], ...data.campaigns.map((c) => [c.id, c.name])];
  const performance = data.metrics;
  const campaignForm = form([
    field('Campaign name', 'name', { required: true }),
    field('Organic platform', 'channel', { options: providers, required: true }),
    field('Objective', 'objective', { type: 'textarea', required: true }),
    field('Start date', 'startsAt', { type: 'date' }), field('End date', 'endsAt', { type: 'date' }),
  ], 'Create £0 campaign', async (v) => { await api('/api/marketing/campaigns', v); await render(); });
  const metricForm = form([
    field('Platform', 'provider', { options: providers, required: true }),
    field('Metric date', 'date', { type: 'date', required: true }),
    field('Impressions', 'impressions', { type: 'number' }), field('Clicks', 'clicks', { type: 'number' }),
    field('Leads', 'leads', { type: 'number' }), field('Conversions', 'conversions', { type: 'number' }),
    field('Spend (must be £0)', 'spendPence', { type: 'number', value: '0' }),
  ], 'Record verified results', async (v) => { await api('/api/marketing/metrics', v); await render(); });
  return [
    h('p', { class: 'muted' }, 'Organic marketing workspace. Drafts require owner approval. Scheduled posts without a verified official API connection appear as manual tasks. Paid ads, paid AI and spend are disabled.'),
    h('div', { class: 'cards' }, stat('Active campaigns', data.campaigns.filter((c) => c.status === 'active').length), stat('Scheduled / manual posts', data.publications.filter((p) => ['scheduled', 'manual_required'].includes(p.status)).length), stat('Published posts', data.content.filter((c) => c.status === 'posted').length), stat('Impressions', performance.impressions), stat('Clicks', performance.clicks), stat('Leads', performance.leads), stat('Conversions', performance.conversions), stat('Marketing spend', money(performance.spend_pence))),
    h('h3', {}, 'Platform connections'),
    h('p', { class: 'muted' }, 'OAuth credentials are never collected in this dashboard. Google OAuth is prepared for read-only Analytics/Search Console access and Business Profile access; API verification is still required. Store app secrets in Cloudflare Worker secrets, never in this dashboard or D1.'),
    h('div', { class: 'row' },
      act('Connect Google analytics and Search Console', async () => { const out = await api('/api/marketing/connections/google/start', { purpose: 'read_only' }); location.assign(out.authorizationUrl); return false; }, { refresh: false }),
      act('Connect Google Business Profile', async () => { const out = await api('/api/marketing/connections/google/start', { purpose: 'business_profile' }); location.assign(out.authorizationUrl); return false; }, { refresh: false }),
      act('Disconnect Google', async () => { if (!confirm('Remove Google tokens from Fox Digital and revoke this connection?')) return false; const out = await api('/api/marketing/connections/google/disconnect', {}); toast(out.revoked ? 'Google disconnected and token revoked.' : 'Local token removed. Check the Google account security page to confirm revocation.'); }, { cls: 'ghost' }),
    ),
    h('div', { class: 'row' },
      act('Read Search Console (last 28 days)', async () => { googleReadResults = { kind: 'search', data: await api('/api/marketing/google/search-console', {}) }; }),
      act('Read Analytics (last 28 days)', async () => { googleReadResults = { kind: 'analytics', data: await api('/api/marketing/google/analytics', {}) }; }),
    ),
    googleReadResults && h('details', { open: true }, h('summary', {}, googleReadResults.kind === 'search' ? `Search Console · ${googleReadResults.data.startDate} to ${googleReadResults.data.endDate}` : `Google Analytics · ${googleReadResults.data.account}`),
      googleReadResults.kind === 'search' ? (googleReadResults.data.properties.length ? googleReadResults.data.properties.map((property) => h('section', {}, h('h4', {}, property.siteUrl), table([['Search query', (row) => row.query], ['Clicks', (row) => row.clicks], ['Impressions', (row) => row.impressions], ['CTR', (row) => `${(100 * row.ctr).toFixed(1)}%`], ['Average position', (row) => row.position.toFixed(1)]], property.rows, 'No Search Console query data for this period.'))) : h('p', { class: 'muted' }, 'No verified Search Console site properties are available for this Google account.')) :
        (googleReadResults.data.properties.length ? googleReadResults.data.properties.map((property) => h('section', {}, h('h4', {}, `${property.displayName} · ${property.property}`), table([['Date', (row) => row.date], ['Sessions', (row) => row.sessions], ['Active users', (row) => row.activeUsers], ['Conversions', (row) => row.conversions]], property.rows, 'No Analytics rows for this period.'))) : h('p', { class: 'muted' }, 'No accessible GA4 properties were returned.'))),
    table([['Platform', (p) => p.name], ['API', (p) => p.api], ['Status', (p) => pill(p.status)], ['What connection requires', (p) => p.connection], ['Automatic publishing', (p) => p.canPublishAutomatically ? 'Available' : 'Not available']], data.platforms),
    h('h3', {}, 'Campaign calendar'), campaignForm,
    table([['Campaign', (c) => c.name], ['Platform', (c) => data.platforms.find((p) => p.id === c.channel)?.name || c.channel], ['Objective', (c) => c.objective], ['Dates', (c) => `${c.starts_at || 'No start'} – ${c.ends_at || 'No end'}`], ['Status', (c) => pill(c.status)], ['', (c) => c.status === 'planned' && c.channel !== 'google_ads' && act('Activate (organic only)', () => api(`/api/marketing/campaigns/${c.id}/status`, { status: 'active' }), { cls: 'ghost' })]], data.campaigns, 'No campaigns yet.'),
    h('div', { class: 'row' }, act('Draft daily organic post', () => api('/api/cycle/marketing', {})), act('Prepare ad copy (does not activate ads)', () => api('/api/cycle/ads', {})), act('Create weekly report', () => api('/api/marketing/report', {}))),
    h('h3', {}, 'Content calendar and review'),
    ...data.content.map((m) => {
      const publication = data.publications.find((p) => p.content_id === m.id);
      const asset = data.assets.find((a) => a.content_id === m.id);
      const imageHref = asset ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(asset.svg_content)}` : '';
      return h('div', { class: 'card', style: 'margin-top:.7rem' },
        h('div', { class: 'row' }, h('strong', {}, m.title), pill(m.status), publication && pill(publication.status),
          h('span', { class: 'muted' }, ` · ${data.platforms.find((p) => p.id === m.channel)?.name || m.channel} · ${when(m.scheduled_at || m.created_at)}`)),
        asset && h('div', {}, h('img', { src: imageHref, alt: `Fox Digital promotional image: ${m.title}`, style: 'display:block;width:min(100%,320px);aspect-ratio:1;object-fit:contain;border:1px solid #303832;margin:12px 0' }), h('a', { href: imageHref, download: `fox-digital-${m.id}.svg` }, 'Download promotional image (SVG)')),
        h('pre', {}, m.body),
        m.published_url && h('p', {}, h('a', { href: m.published_url, target: '_blank', rel: 'noopener noreferrer' }, 'Open published post')),
        h('div', { class: 'row' },
          act('Copy', () => copy(m.body), { refresh: false, cls: 'ghost' }),
          m.status === 'approved' && (!publication || ['cancelled', 'failed'].includes(publication.status)) && form([
            field('Schedule time', 'scheduledAt', { type: 'datetime-local', required: true }),
            field('Platform', 'provider', { options: providers, value: m.channel, required: true }),
            field('Campaign', 'campaignId', { options: campaignOptions }),
          ], 'Schedule approved post', async (v) => { await api(`/api/marketing/${m.id}/schedule`, v); await render(); }),
          publication?.status === 'manual_required' && h('span', { class: 'muted' }, 'Due for manual posting: use Copy, publish in the platform account, then record the post URL.'),
          publication?.status === 'manual_required' && form([field('Published post URL (https)', 'url', { type: 'url' })], 'Record as published', async (v) => { await api(`/api/marketing/${m.id}/posted`, v); await render(); }),
          publication && ['scheduled', 'manual_required'].includes(publication.status) && act('Cancel schedule', () => api(`/api/marketing/${m.id}/cancel`, {}), { cls: 'ghost' }),
          m.status === 'approved' && !publication && act('Mark manually posted', () => api(`/api/marketing/${m.id}/posted`, {}), { cls: 'ghost' }),
        ),
        h('details', {}, h('summary', {}, 'Record post performance'), form([
          field('Impressions', 'impressions', { type: 'number' }), field('Clicks', 'clicks', { type: 'number' }),
          field('Leads', 'leads', { type: 'number' }), field('Conversions', 'conversions', { type: 'number' }),
          field('Date', 'date', { type: 'date', required: true }),
        ], 'Save £0 organic metrics', async (v) => { await api(`/api/marketing/${m.id}/metrics`, { ...v, provider: m.channel, spendPence: 0 }); await render(); })),
      );
    }),
    h('h3', {}, 'Verified performance data'), metricForm,
    h('h3', {}, 'Weekly reports'),
    data.reports.map((row) => { let report; try { report = JSON.parse(row.report_json); } catch { report = {}; } return h('details', {}, h('summary', {}, `${row.period_start} – ${row.period_end}`), h('p', {}, `${report.postsPublished || 0} published · ${report.metrics?.impressions || 0} impressions · ${report.metrics?.clicks || 0} clicks · ${report.metrics?.leads || 0} leads · ${report.metrics?.conversions || 0} conversions · £0 spend`), (report.conclusions || []).map((item) => h('p', { class: 'muted' }, item)), report.channelPerformance?.map((item) => h('p', {}, `${item.provider}: ${item.impressions || 0} impressions · ${item.clicks || 0} clicks · ${item.leads || 0} leads · ${item.conversions || 0} conversions`)), report.inboundEnquiriesByServiceAndSource?.map((item) => h('p', {}, `${item.enquiries} inbound enquiries · ${item.service_type} · ${item.source}`)), (report.nextSteps || []).map((item) => h('p', {}, item))); }),
  ];
}

async function support() {
  return [h('h3', {}, 'Customer requests'), table([['When', (s) => when(s.created_at)], ['Client', (s) => `${s.business_name} · ${s.email}`], ['Message', (s) => h('pre', {}, s.message)], ['Status', (s) => pill(s.status)], ['', (s) => s.status === 'open' && h('div', { class: 'row' }, h('a', { class: 'button', href: `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent('Your Fox Digital request')}` }, 'Reply by email'), act('Close', () => api(`/api/support/${s.id}/close`, {}), { cls: 'ghost' }))]], await list('support'), 'No customer requests.'),
    h('h3', {}, 'Messages'), h('p', { class: 'muted' }, 'Nothing is sent automatically. After approval, send from your own email.'), table([['Client', (m) => m.business_name], ['Direction', (m) => (m.direction === 'in' ? 'Received' : 'Reply')], ['Message', (m) => h('pre', {}, m.body)], ['Status', (m) => pill(m.status)], ['', (m) => m.status === 'approved' && m.email && h('a', { class: 'button', href: `mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent('Fox Digital')}&body=${encodeURIComponent(m.body)}` }, 'Open in email')]], await list('messages'))];
}

async function finance(o) {
  const f = o.finance;
  const stripeEvents = await list('stripe_events');
  const orders = await list('orders');
  return [h('div', { class: 'cards' }, stat('Received', money(f.revenue)), stat('Outstanding', money(f.outstanding)), stat('Approved expenses', money(f.expenses)), stat('Net', money(f.revenue - f.expenses))),
    h('p', { class: 'muted' }, 'Record expenses here for bookkeeping. Approval marks an expense as reviewed in the ledger only; it never pays anyone or moves money.'),
    h('h3', {}, 'Online orders'),
    table([['Date', (o) => when(o.created_at)], ['Order', (o) => o.id.slice(0,8).toUpperCase()], ['Customer', (o) => o.business_name + ' · ' + o.email], ['Items', (o) => { try { return JSON.parse(o.items).map(x => x.name).join(', '); } catch { return '–'; } }], ['Project brief', (o) => { try { const items=JSON.parse(o.items); const entries=items.flatMap(x=>Object.entries(x.requirements||{}).map(([k,v])=>`${k}: ${v}`)); return entries.length ? h('details', {}, h('summary', {}, 'View answers'), h('pre', {}, entries.join('\\n'))) : 'No brief'; } catch { return '–'; } }], ['Due now', (o) => money(o.total)], ['Project total', (o) => money(o.contract_total)], ['Status', (o) => pill(o.status)]], orders, 'No online orders yet.'),
    h('h3', {}, 'Stripe event inbox'),
    h('p', { class: 'muted' }, 'Verified Stripe notifications appear here. Successful project checkouts and hosting subscription lifecycle events are matched automatically; unrelated payments, refunds and disputes remain for owner review. Duplicate deliveries are stored once.'),
    table([['Received', (e) => when(e.received_at)], ['Event', (e) => e.event_type], ['Payment / object', (e) => e.object_id || '–'], ['Amount', (e) => e.amount == null ? '–' : money(e.amount)], ['Currency', (e) => (e.currency || '–').toUpperCase()], ['Customer', (e) => e.customer_email || e.customer_id || '–'], ['Payment link', (e) => e.payment_link_id || '–'], ['Status', (e) => pill(e.status)]], stripeEvents, 'No Stripe events received. Configure a Stripe webhook endpoint to send events to this Worker.'),
    h('h3', {}, 'Payments'), table([['When', (p) => when(p.created_at)], ['Invoice', (p) => p.number], ['Method', (p) => p.method], ['Amount', (p) => money(p.amount)], ['Reference', (p) => p.reference || '–']], await list('payments'), 'No payments recorded.'),
    h('h3', {}, 'Expenses'), table([['Description', (e) => e.description], ['Amount', (e) => money(e.amount)], ['Status', (e) => pill(e.status)]], await list('expenses'), 'No expenses.'),
    form([field('Description', 'description', { required: true }), field('Amount in £', 'amount', { required: true })], 'Record expense', async (v) => { await api('/api/expenses', { description: v.description, amount: toPence(v.amount) }); await render(); })];
}

async function invoices() {
  const printInvoice = async (id, number) => download(new Blob([(await api(`/api/invoices/${id}/html`)).html], { type: 'text/html' }), `${number}.html`);
  return [h('p', { class: 'muted' }, 'Download an invoice, open it, then print or save as PDF. Record payments only after funds arrive. Refund approvals only record a refund after you have independently sent the money back through Stripe, PayPal or your bank; they do not move money.'), table([['Number', (i) => i.number], ['Client', (i) => i.business_name || '–'], ['Kind', (i) => i.kind], ['Amount', (i) => money(i.amount)], ['Paid', (i) => money(i.paid)], ['Status', (i) => pill(i.status)], ['', (i) => h('div', { class: 'row' }, act('Download', () => printInvoice(i.id, i.number), { refresh: false, cls: 'ghost' }),
    i.status === 'issued' && act('Record payment', async () => { const v = prompt('Amount received in £', ((i.amount - i.paid) / 100).toFixed(2)); if (!v) return false; const method = prompt('Method: bank, stripe or paypal', 'bank'); if (!method) return false; await api(`/api/invoices/${i.id}/payment`, { amount: toPence(v), method }); }),
    i.paid > 0 && act('Record completed refund', async () => { if (!confirm('Have you already sent this refund to the customer through your payment provider or bank? This only records it in Fox Digital.')) return false; const v = prompt('Refund amount in £'); if (!v) return false; await api(`/api/invoices/${i.id}/refund`, { amount: toPence(v) }); }, { cls: 'ghost', done: 'Added to Approvals' }))]], await list('invoices'), 'No invoices yet.')];
}

async function approvals() {
  const rows = await list('approvals');
  const pending = rows.filter((a) => a.status === 'pending');
  const detail = async (a, box) => {
    if (a.type === 'publish_content') { const m = (await list('marketing')).find((x) => x.id === a.ref_id); box.replaceChildren(h('pre', {}, m?.body || 'Not found')); }
    else if (a.type === 'external_message') { const m = (await list('messages')).find((x) => x.id === a.ref_id); box.replaceChildren(h('pre', {}, m?.body || 'Not found')); }
    else if (a.type === 'issue_invoice') box.replaceChildren(h('iframe', { sandbox: '', title: 'Invoice preview', srcdoc: (await api(`/api/invoices/${a.ref_id}/html`)).html }));
    else if (a.type === 'spend') { const e = (await list('expenses')).find((x) => x.id === a.ref_id); box.replaceChildren(h('p', {}, e ? `${e.description} — ${money(e.amount)}` : 'Expense record not found.'), h('p', { class: 'muted' }, 'Approving this item records the expense in the ledger only. No payment or transfer is made.')); }
    else if (a.type === 'deploy_handover') box.replaceChildren(h('a', { class: 'button', href: `#project/${a.ref_id}` }, 'Review project'));
    else box.replaceChildren(h('pre', {}, JSON.stringify(JSON.parse(a.payload), null, 2)));
  };
  return [pending.length === 0 && h('p', { class: 'muted' }, 'Nothing waiting for you.'),
    pending.map((a) => {
      const box = h('div');
      const url = h('input', { type: 'url', placeholder: 'https://client-site.pages.dev', 'aria-label': 'Live URL' });
      const ack = h('input', { type: 'checkbox' }), dep = h('input', { type: 'checkbox' }), offline = h('input', { type: 'checkbox' });
      const warnings = JSON.parse(a.payload).warnings || [];
      return h('div', { class: 'card', style: 'margin-bottom:.7rem' }, h('div', { class: 'row' }, h('strong', {}, a.title), pill(a.type)),
        a.type === 'deploy_handover' && [h('label', {}, 'Live URL (required for websites)', url), warnings.length > 0 && h('p', {}, 'Warnings: ' + warnings.join('; ')), h('label', { class: 'check' }, ack, 'I have checked any QA warnings'), h('label', { class: 'check' }, dep, 'Hand over even if the deposit is unpaid'), h('label', { class: 'check' }, offline, 'Websites: I hold the customer\'s written approval (not given on their status page)')], box,
        h('div', { class: 'row' }, act('View details', () => detail(a, box), { refresh: false, cls: 'ghost' }),
          act('Approve', () => api(`/api/approvals/${a.id}`, { approve: true, liveUrl: url.value.trim(), acknowledgeWarnings: ack.checked, allowUnpaidDeposit: dep.checked, approvedOutsidePortal: offline.checked }), { done: 'Approved' }),
          act('Reject', () => api(`/api/approvals/${a.id}`, { approve: false }), { cls: 'danger', done: 'Rejected' })));
    }),
    h('h3', {}, 'History'), table([['Title', (a) => a.title], ['Status', (a) => pill(a.status)], ['Decided', (a) => when(a.decided_at)]], rows.filter((a) => a.status !== 'pending'))];
}
const logs = async () => table([['When', (l) => when(l.created_at)], ['Who', (l) => l.actor], ['Action', (l) => l.action], ['Detail', (l) => l.detail]], await list('logs'));
const agents = async (o) => {
  const [health, queue, businessReports] = await Promise.all([api('/api/agent-health'), api('/api/agent-queue'), api('/api/business-reports')]);
  const failed = health.agents.reduce((n, a) => n + Number(a.failed_24h || 0), 0);
  const completed = health.agents.reduce((n, a) => n + Number(a.completed_24h || 0), 0);
  const skipped = health.agents.reduce((n, a) => n + Number(a.skipped_24h || 0), 0);
  const enabledScheduled = health.agents.filter((a) => SCHEDULED_AGENT_CODES.has(a.code) && a.enabled).length;
  const enabledGates = health.agents.filter((a) => PROJECT_TYPE_GATES.has(a.code) && a.enabled).length;
  const counts = queue.counts || {};
  const reports = businessReports.reports || [];
  return [h('div', { class: 'row' }, act('Run full business cycle', runCycle), act('Process next queued task', async () => { const r = await api('/api/agent-queue/process', {}); toast(r.summary || r.status); })),
    act('Create today’s business report', () => api('/api/business-reports/daily', {}), { cls: 'ghost' }),
    Number(counts.failed || 0) > 0 && h('div', { class: 'alert', role: 'alert' }, `${counts.failed} queued task(s) exhausted retries and need owner review. Open the durable queue below for the failed step and its last result.`),
    h('p', { class: 'muted' }, o.ai.connected && o.settings.ai_enabled === '1' ? 'AI wording is enabled; prices, money and approvals remain rule-based.' : 'Scheduled specialists use deterministic rules and templates. External AI calls are disabled by the zero-spend policy.'),
    h('p', { class: 'muted' }, 'Website and Discord are project-type gates: they control whether the Builder may build those project types. They are not separate scheduled specialists.'),
    h('div', { class: 'cards' }, stat('Completed (24h)', completed), stat('Failed (24h)', failed), stat('Skipped (24h)', skipped), stat('Enabled scheduled specialists', enabledScheduled), stat('Enabled project-type gates', enabledGates)),
    h('h3', {}, 'Durable work queue'),
    h('div', { class: 'cards' }, stat('Queued', counts.queued || 0), stat('Running', counts.running || 0), stat('Completed', counts.done || 0), stat('Failed', counts.failed || 0)),
    table([['Step', (t) => t.step_name], ['Agent', (t) => t.agent_code], ['Status', (t) => pill(t.status)], ['Attempts', (t) => `${t.attempts}/${t.max_attempts}`], ['Next run', (t) => when(t.available_at)], ['Error / result', (t) => t.last_error || t.result_summary || '—']], queue.recent),
    h('h3', {}, 'Daily business reports'), reports.length ? reports.map((item) => { let report = {}; try { report = JSON.parse(item.report_json); } catch {} return h('details', {}, h('summary', {}, item.report_date), h('p', {}, `${report.inboundEnquiries || 0} new enquiries · ${report.finance?.customers || 0} customers · ${report.finance?.open_projects || 0} open projects · ${report.finance?.pending_approvals || 0} pending approvals`), h('p', {}, `Queue: ${report.queue?.queued || 0} queued · ${report.queue?.failed || 0} failed · ${report.queue?.done || 0} complete`), h('p', {}, `Failures today: ${report.failures?.failed_steps || 0} steps · ${report.failures?.exhausted_queue_tasks || 0} exhausted tasks`), h('p', {}, `Marketing: ${report.marketing?.impressions || 0} impressions · ${report.marketing?.clicks || 0} clicks · ${report.marketing?.leads || 0} leads · £0 spend`)); }) : h('p', { class: 'muted' }, 'No daily report has been created yet.'),
    agentTable(health.agents, true), h('h3', {}, 'Recent execution history'),
    table([['When', (t) => when(t.created_at)], ['Agent', (t) => t.agent_code], ['Result', (t) => t.summary], ['Status', (t) => pill(t.status)]], health.recentTasks)];
};

const LABELS = { business_name: 'Trading name', legal_name: 'Your legal name (required on invoices and site)', business_address: 'Business address (required on invoices and site)', contact_email: 'Contact email', bank_account_name: 'Bank account name', bank_sort_code: 'Sort code', bank_account_number: 'Account number', paypal_note: 'PayPal note', site_url: 'Public site URL (https)', hot_score: 'Hot lead score (0–100)', ai_enabled: 'AI writing (1 = on, 0 = off)' };
async function settings(o) {
  const ai = o.ai;
  const providers = (ai.providers || []).map((p) => h('p', { class: 'muted' }, `${p.id}: ${p.enabled ? 'enabled' : p.configured ? 'key present, provider disabled' : 'not configured'} · ${p.model}`));
  return [h('div', { class: 'card' }, h('strong', {}, 'AI writing'), h('p', {}, !ai.connected ? 'No AI provider is enabled: templates are used.' : o.settings.ai_enabled === '1' ? `On. ${ai.usedToday} of ${ai.dailyLimit} calls used today (UTC).` : 'Switched off: templates are used.'), providers,
      ai.connected && act('Test AI', async () => { const r = await api('/api/ai/test', {}); toast(`AI replied: ${r.text || 'OK'} · ${r.provider} (${r.model})`); return false; }, { refresh: false })),
    h('p', { class: 'muted' }, 'External providers require EXTERNAL_AI_ENABLED=1 and API keys stored as Cloudflare Worker secrets. Keep provider accounts on free tiers; this app does not enable paid billing.'),
    form(Object.entries(LABELS).map(([k, l]) => field(l, k, { value: o.settings[k], type: k === 'business_address' ? 'textarea' : 'text' })), 'Request change', async (v) => { await api('/api/settings', { changes: v }); toast('Added to Approvals'); await render(); })];
}
async function security(o) {
  const ops = await api('/api/operational-alerts');
  return [h('div', { class: 'card' }, h('p', {}, o.stopped ? 'Emergency stop is ON. Autonomous actions and approvals are paused.' : 'Autonomous actions are running.'), act(o.stopped ? 'Turn emergency stop off' : 'EMERGENCY STOP', async () => { if (o.stopped && !confirm('Resume autonomous actions?')) return false; await api('/api/emergency-stop', { on: !o.stopped }); }, { cls: o.stopped ? '' : 'danger' })),
    h('h3', {}, `Operational alerts · ${ops.counts?.open || 0} open`),
    ops.alerts.length ? table([['Category', (a) => a.category.replace(/_/g, ' ')], ['Issue', (a) => a.summary], ['Occurrences', (a) => a.occurrences], ['Last seen', (a) => when(a.last_seen)], ['Status', (a) => pill(a.status)], ['', (a) => a.status === 'open' && act('Resolve', () => api(`/api/operational-alerts/${a.id}/resolve`, {}), { cls: 'ghost' })]], ops.alerts, 'No operational alerts.') : h('p', { class: 'muted' }, 'No operational alerts recorded.'),
    h('p', { class: 'muted' }, 'Cloudflare Workers Issues emails the account owner when a real-time Worker issue is detected. This log adds application-level sign-in, integration, database, scheduled-job and task failures; review Cloudflare Issues and logs for technical detail.'),
    h('h3', {}, 'Change password'), form([field('Current password', 'current', { type: 'password', required: true }), field('New password (12+ characters)', 'next', { type: 'password', required: true })], 'Change and sign out', async (v) => { await api('/api/auth/password', v); store.set(null); render(); }),
    h('h3', {}, 'Session'), act('Sign out', async () => { await api('/api/auth/logout', {}); store.set(null); }, { cls: 'ghost' })];
}

const PAGES = { overview: ['Overview', overview], agents: ['AI agents', agents], leads: ['Leads', leads], customers: ['Customers', customers], pipeline: ['Sales pipeline', pipeline], projects: ['Projects', projects], website: ['Website builder', websitePage], hosting: ['Website hosting', hostingPage], discord: ['Discord', discordPage], marketing: ['Marketing', marketing], support: ['Support', support], finance: ['Finance', finance], invoices: ['Invoices', invoices], approvals: ['Approvals', approvals], logs: ['Activity logs', logs], settings: ['AI / settings', settings], security: ['Security', security], lead: ['Lead', leadPage, 'leads'], project: ['Project', projectPage, 'projects'] };

async function loginPage() {
  const { needsSetup } = await api('/api/auth/state');
  root.replaceChildren(h('div', { class: 'login' }, h('h2', {}, 'Fox Digital'), h('p', { class: 'muted' }, needsSetup ? 'Create the owner account.' : 'Owner sign in.'),
    form([needsSetup && field('Setup token', 'setupToken', { type: 'password', required: true }), field('Email', 'email', { type: 'email', required: true }), field(needsSetup ? 'Password (12+ characters)' : 'Password', 'password', { type: 'password', required: true })], needsSetup ? 'Create account' : 'Sign in',
      async (v) => { await api(needsSetup ? '/api/auth/setup' : '/api/auth/login', v); store.set(null); await render(); })));
}

let renderId = 0, lastRoute = '';
async function render() {
  const mine = ++renderId;
  try {
    const [key = 'overview', id] = location.hash.slice(1).split('/');
    const [title, page, parent] = PAGES[key] || PAGES.overview;
    const [o, s] = await Promise.all([api('/api/overview'), api('/api/settings')]);
    const content = await page({ ...o, ...s }, id);
    if (mine !== renderId) return;
    const nav = h('nav', { 'aria-label': 'Sections' }, Object.entries(PAGES).filter(([, v]) => !v[2]).map(([k, [t]]) => h('a', { href: `#${k}`, 'aria-current': (parent || key) === k ? 'page' : false }, t, k === 'approvals' && o.finance.pending_approvals > 0 && h('span', { class: 'badge' }, String(o.finance.pending_approvals)))));
    const y = scrollY;
    root.replaceChildren(h('div', { class: 'layout' }, h('aside', {}, h('h1', {}, 'Fox Digital'), nav), h('main', {}, o.stopped && h('div', { class: 'alert' }, 'Emergency stop is on.'), h('h2', {}, title), [content].flat(Infinity).filter(Boolean))));
    root.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    scrollTo(0, lastRoute === location.hash ? y : 0); lastRoute = location.hash;
  } catch (e) {
    if (e.status === 401 || e.message === 'Please sign in') return await loginPage();
    if (!store.get()) return;
    root.replaceChildren(h('div', { class: 'login' }, h('p', {}, e.message), h('div', { class: 'row' }, act('Try again', () => true), act('Sign out', () => store.set(null), { cls: 'ghost' }))));
  }
}
addEventListener('hashchange', render);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
