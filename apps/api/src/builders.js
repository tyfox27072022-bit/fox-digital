// Rule-based deliverable builders and QA. Pure functions: no database, no network, no paid AI.
// Rule: never invent testimonials, reviews, clients, statistics or contact details.
import { esc } from './lib.js';
import { deliveryPacks, packsOnly } from './packs.js';

const NAMED = { navy: '#14213d', blue: '#1d4ed8', red: '#b91c1c', green: '#15803d', orange: '#c2410c', purple: '#6d28d9', pink: '#be185d', teal: '#0f766e', black: '#111827', grey: '#374151', gray: '#374151', brown: '#78350f', gold: '#92700c', yellow: '#a16207' };

function luminance(h) {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
function darken(h) {
  while (contrast(h, '#ffffff') < 4.5) h = '#' + [1, 3, 5].map((i) => Math.floor(parseInt(h.slice(i, i + 2), 16) * 0.85).toString(16).padStart(2, '0')).join('');
  return h;
}
export function palette(colours = '') {
  const found = [...String(colours).toLowerCase().matchAll(/#[0-9a-f]{6}\b|\b[a-z]+\b/g)].map((m) => (m[0][0] === '#' ? m[0] : NAMED[m[0]])).filter(Boolean);
  return { primary: darken(found[0] || '#14213d'), accent: darken(found[1] || '#1d4ed8') };
}

const list = (s) => String(s || '').split(/[,\n;]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
const slug = (s, i) => (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section') + '-' + i;
const todo = (label) => `<span class="todo">[Add: ${esc(label)}]</span>`;

export function websiteSections(lead) {
  const pages = list(lead.intake?.pages).filter((p) => !/^(home|contact)$/i.test(p));
  return pages.length ? pages : lead.service_type === 'landing' ? ['What we offer'] : ['Services', 'About'];
}

// Landing pages stay on one page. Every other website service gets one file per section.
const isSinglePage = (lead) => lead.service_type === 'landing';

function pageNames(titles) {
  const used = new Set(['index', 'contact']);
  return titles.map((title) => {
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    return `${name}.html`;
  });
}

// copy (optional): AI wording already checked by safeText. Anything missing stays a placeholder.
export function buildWebsite(lead, copy) {
  const i = lead.intake || {};
  const name = lead.business_name;
  const single = isSinglePage(lead);
  const titles = websiteSections(lead);
  const files = pageNames(titles);
  const sections = titles.map((title, n) => ({ title, id: slug(title, n), file: files[n], text: copy?.sections?.[n] }));
  const goals = list(i.goals);
  const { primary, accent } = palette(i.colours);
  const description = `${name}: ${goals[0] || titles.join(', ')}`.slice(0, 155);
  const mail = lead.email ? `<a class="button" href="mailto:${esc(lead.email)}">Email ${esc(name)}</a>` : todo('contact email');
  const body = (s) => `<p>${s.text ? esc(s.text) : todo(`text for the "${s.title}" section`)}</p>`;
  const contactLink = single ? '#contact' : 'contact.html';
  const navItems = [...(single ? [] : [['index.html', 'Home']]), ...sections.map((s) => [single ? `#${s.id}` : s.file, s.title]), [contactLink, 'Contact']];
  const document = (file, pageTitle, main) => `<!doctype html>
<html lang="en-GB">${copy ? '\n<!-- ai-draft -->' : ''}
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(description)}">
<link rel="stylesheet" href="styles.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="wrap bar"><strong>${esc(name)}</strong><nav aria-label="Main">${navItems.map(([href, label]) => `<a href="${href}"${href === file ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('')}</nav></div></header>
<main id="main">
${main}
</main>
<footer><div class="wrap"><p>&copy; ${new Date().getUTCFullYear()} ${esc(name)}</p><p>${todo('legal trader name and business address')}</p></div></footer>
</body>
</html>
`;
  const hero = `<section class="hero"><div class="wrap"><h1>${esc(name)}</h1><p>${copy?.tagline ? esc(copy.tagline) : todo('one sentence saying what you do, for whom, and where')}</p><a class="button light" href="${contactLink}">Get in touch</a></div></section>`;
  const contact = (heading) => `<section id="contact" class="contact"><div class="wrap"><${heading}>Contact</${heading}><p>${mail}</p></div></section>`;
  const home = document('index.html', name, single
    ? [hero, ...sections.map((s) => `<section id="${s.id}"><div class="wrap"><h2>${esc(s.title)}</h2>${body(s)}</div></section>`), contact('h2')].join('\n')
    : `${hero}\n<section><div class="wrap"><h2>Explore</h2><ul>${sections.map((s) => `<li><a href="${s.file}">${esc(s.title)}</a></li>`).join('')}</ul></div></section>`);
  const extraPages = single ? [] : [
    ...sections.map((s) => ({ path: s.file, content: document(s.file, `${s.title} | ${name}`, `<section><div class="wrap"><h1>${esc(s.title)}</h1>${body(s)}</div></section>`) })),
    { path: 'contact.html', content: document('contact.html', `Contact | ${name}`, contact('h1')) },
  ];

  const css = `:root{--primary:${primary};--accent:${accent};--ink:#17202e;--soft:#f3f5f9}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;font:17px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#fff}
.wrap{max-width:62rem;margin:0 auto;padding:0 1.25rem}
.skip{position:absolute;left:-999px}.skip:focus{left:1rem;top:1rem;background:#fff;padding:.5rem;z-index:2}
header{border-bottom:1px solid #e3e7ee}.bar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.5rem 1.5rem;padding-top:1rem;padding-bottom:1rem}
nav{display:flex;flex-wrap:wrap;gap:1.1rem}nav a{color:var(--primary);text-decoration:none}nav a:hover,nav a[aria-current=page]{text-decoration:underline}
.hero{background:var(--primary);color:#fff;padding:5rem 0}h1{font-size:clamp(2rem,7vw,3.5rem);line-height:1.1;margin:0 0 1rem;overflow-wrap:anywhere}
h2{color:var(--primary);margin-top:0}section{padding:3.5rem 0}section:nth-of-type(odd):not(.hero){background:var(--soft)}
.button{display:inline-block;background:var(--accent);color:#fff;padding:.75rem 1.3rem;border-radius:.4rem;text-decoration:none;font-weight:600}
.button.light{background:#fff;color:var(--primary)}
.todo{background:#fef3c7;color:#713f12;padding:0 .3rem;border-radius:.2rem}
footer{border-top:1px solid #e3e7ee;padding:1.5rem 0;font-size:.9rem}
a:focus-visible{outline:3px solid #f59e0b;outline-offset:2px}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;

  return [
    { path: 'index.html', content: home },
    { path: 'styles.css', content: css },
    ...extraPages,
    { path: 'README.md', content: `# ${name} website\n\nStatic site: ${['index.html', ...extraPages.map((p) => p.path), 'styles.css'].join(', ')}. No build step.\n\n## Before handover\nReplace every highlighted [Add: ...] placeholder with text supplied or approved by the client.\n\n## Client brief\n- Goals: ${goals.join('; ') || 'not given'}\n- Pages: ${i.pages || 'not given'}\n- Colours: ${i.colours || 'not given'}\n- References: ${i.references || 'none'}\n\n## Free hosting (pick one)\n1. Cloudflare Pages: Workers & Pages > Create > Pages > Upload assets, then drag this folder in.\n2. Netlify: app.netlify.com/drop, then drag this folder in.\n3. GitHub Pages: push to a public repository, then Settings > Pages > deploy from branch.\n\nSend the client the live URL.\n` },
    { path: 'SEO-CHECKLIST.md', content: `# SEO checklist for ${name}\n- [ ] Page title says what the business does and where\n- [ ] Meta description rewritten in plain English (under 155 characters)\n- [ ] One H1 per page\n- [ ] Images have alt text and are compressed\n- [ ] Free Google Business Profile claimed by the client (if local)\n- [ ] Site added to Google Search Console and Bing Webmaster Tools\n- [ ] Tested on a phone; Lighthouse run in Chrome or Edge\n- [ ] Cloudflare Web Analytics added if the client wants it\n` },
    { path: 'ACCESS.txt', content: `ACCESS AND HANDOVER: ${name}\n\nLive URL: (record when deployed)\nHosting account owner: (the client should own it)\nDomain registrar: (client's own account, if any)\nFiles: ${['index.html', ...extraPages.map((p) => p.path), 'styles.css'].join(', ')}\n\nNever write passwords in this file. Transfer ownership using the host's own invite feature.\n` },
  ];
}

export function discordPlan(lead) {
  const needs = `${lead.intake?.discordNeeds || ''} ${lead.intake?.goals || ''}`.toLowerCase();
  const categories = [
    { name: 'Start here', channels: [{ name: 'welcome', readOnly: true }, { name: 'rules', readOnly: true }, { name: 'announcements', readOnly: true }] },
    { name: 'Community', channels: [{ name: 'general' }, { name: 'introductions' }, { name: 'Lounge', voice: true }] },
    { name: 'Support', channels: [{ name: 'help' }, { name: 'feedback' }] },
    { name: 'Team', staffOnly: true, channels: [{ name: 'staff-chat' }, { name: 'mod-log' }] },
  ];
  if (/gam|clan|stream/.test(needs)) categories.splice(2, 0, { name: 'Play', channels: [{ name: 'looking-for-group' }, { name: 'clips' }, { name: 'Squad', voice: true }] });
  if (/shop|order|customer|client|sell|product/.test(needs)) categories.splice(2, 0, { name: 'Customers', channels: [{ name: 'product-news', readOnly: true }, { name: 'order-help' }] });
  return { roles: [{ name: 'Staff', color: 0x1d4ed8 }, { name: 'Member', color: 0x64748b }], categories };
}

export function buildDiscord(lead) {
  const plan = discordPlan(lead);
  const doc = [`# Discord plan: ${lead.business_name}`, '', `Client needs: ${lead.intake?.discordNeeds || lead.intake?.goals || 'not given'}`, '', '## Roles', ...plan.roles.map((r) => `- ${r.name}`), '', '## Channels',
    ...plan.categories.flatMap((c) => [`### ${c.name}${c.staffOnly ? ' (staff only)' : ''}`, ...c.channels.map((x) => `- ${x.voice ? 'voice: ' : '#'}${x.name}${x.readOnly ? ' (read only)' : ''}`)]),
    '', '## Manual settings to check', '- Verification level: Medium or higher', '- Require 2FA for moderator actions', '- Review AutoMod rules', '- Give the Staff role only the permissions it needs', '- Test with a non-staff account before handover'];
  if (lead.service_type === 'discord_flows' || /workflow|ticket|onboard/i.test(lead.intake?.discordNeeds || '')) doc.push('', '## Workflows', '1. Onboarding: use Discord Server Onboarding to assign the Member role.', '2. Support: a forum channel with tags Open / Waiting / Solved.', '3. Announcements: draft, owner approves, then post.');
  return [
    { path: 'discord-plan.md', content: doc.join('\n') + '\n' },
    { path: 'discord-plan.json', content: JSON.stringify(plan, null, 2) },
    { path: 'HANDOVER.txt', content: `DISCORD HANDOVER: ${lead.business_name}\n\n1. Client creates (or already owns) the server. Preferred: they stay owner throughout.\n2. Send the client a non-expiring invite: (record invite link here)\n3. If you created the server, transfer ownership: Server Settings > Members > client's menu > Transfer Ownership.\n4. Remove the setup bot, or reduce its permissions: Server Settings > Integrations.\n5. Leave the server unless the client has a care plan.\n\nNever ask for the client's password or user token.\n` },
  ];
}

export function buildAutomation(lead) {
  const i = lead.intake || {};
  const safe = (s) => String(s || '').replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ');
  const requirements = i.requirements && typeof i.requirements === 'object' ? i.requirements : {};
  const brief = Object.entries(requirements).flatMap(([service, fields]) =>
    Object.entries(fields || {}).map(([key, value]) => '- **' + safe(service) + ' / ' + safe(key) + ':** ' + safe(value))
  );
  const briefSection = brief.length ? brief.join('\n') : '- No structured service brief was supplied.';
  const goal = safe(i.goals) || 'To be confirmed with the client';
  return [
    { path: 'client-brief.md', content: '# Client brief: ' + safe(lead.business_name) + '\n\n## Requested outcome\n' + goal + '\n\n## Service requirements\n' + briefSection + '\n\n## Delivery note\nThis is the customer-supplied brief captured at checkout. Confirm scope, permissions, data handling and acceptance criteria before implementation.\n' },
    { path: 'automation-plan.md', content: '# Automation / digital service plan: ' + safe(lead.business_name) + '\n\n## Requested outcome\n' + goal + '\n\n## Service requirements\n' + briefSection + '\n\n## Proposed free-first setup\nChoose tools only after confirming the customer account, data location, permissions and recurring limits. Google Forms / Sheets / Apps Script is one possible option, not an assumed requirement.\n\n## Delivery steps\n1. Confirm trigger, inputs, outputs and acceptance criteria in writing.\n2. Agree which customer-owned accounts and permissions are required.\n3. Build in a test environment using dummy data.\n4. Test normal, invalid, duplicate and failure cases.\n5. Document setup, ownership, rollback and ongoing costs before handover.\n\n## Limits and safety\nThis pack is a planning starter, not a deployed integration. Do not paste credentials into project files or send customer data externally until the client approves the provider and data flow. Check provider quotas and terms before launch.\n' },
    { path: 'Code.gs', content: '/**\n * ' + safe(lead.business_name) + ': starter scaffold (not production-ready).\n * Requested outcome: ' + goal + '\n * Service requirements are recorded in client-brief.md.\n * Adapt and test against the approved workflow before delivery.\n */\nfunction setup() {\n  const ss = SpreadsheetApp.getActive();\n  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });\n  ScriptApp.newTrigger(\'onNewRow\').forSpreadsheet(ss).onFormSubmit().create();\n}\n\nfunction onNewRow(e) {\n  if (!e || !e.range) return;\n  const sheet = e.range.getSheet();\n  const row = e.range.getRow();\n  const column = sheet.getLastColumn() + 1;\n  sheet.getRange(row, column).setValue(\'NEW \' + new Date().toISOString());\n  // Intentionally no outbound email until the customer approves the data flow.\n}\n' },
  ];
}
export function buildMaintenance(lead) {
  return [{ path: 'maintenance-checklist.md', content: `# Monthly care: ${lead.business_name}\n- [ ] Site loads over HTTPS on phone and desktop\n- [ ] Links and contact form tested\n- [ ] Backup copy of files saved\n- [ ] Domain renewal date checked\n- [ ] Account access reviewed; unused access removed\n- [ ] Agreed small edits completed\n- [ ] Short note drafted for the client (send after approval)\n` }];
}

export const projectType = (serviceType) => ({ website: 'website', landing: 'website', starter_site: 'website', business_site: 'website', refresh: 'website', discord: 'discord', discord_flows: 'discord', automation: 'automation', care: 'maintenance', maintenance: 'maintenance' })[serviceType] || null;
export function build(type, lead, copy) {
  const base = ({ website: buildWebsite, discord: buildDiscord, automation: buildAutomation, maintenance: buildMaintenance })[type](lead, copy);
  const packs = deliveryPacks(lead);
  // Orders such as branding or social posts are filed as "automation" at checkout; give them their brief and packs only.
  return type === 'automation' && packsOnly(lead) ? [base.find((f) => f.path === 'client-brief.md'), ...packs] : [...base, ...packs];
}

// QA: "errors" block handover. "warnings" must be acknowledged by the owner at handover.
export function qaCheck(type, files) {
  const errors = [], warnings = [];
  const get = (p) => files.find((f) => f.path === p)?.content;
  const required = { website: ['index.html', 'styles.css', 'README.md', 'SEO-CHECKLIST.md', 'ACCESS.txt'], discord: ['discord-plan.md', 'HANDOVER.txt'], automation: ['client-brief.md', 'automation-plan.md', 'Code.gs'], maintenance: ['maintenance-checklist.md'] }[type] || [];
  const packOnly = type === 'automation' && !get('Code.gs') && !get('automation-plan.md') && files.some((f) => f.path.startsWith('delivery-'));
  for (const p of packOnly ? ['client-brief.md'] : required) if (!get(p)?.trim()) errors.push(`Missing file: ${p}`);
  if (type === 'website' && get('index.html')) {
    const pages = files.filter((f) => f.path.endsWith('.html'));
    const paths = new Set(files.map((f) => f.path));
    const need = [[/<!doctype html>/i, 'doctype'], [/<html[^>]+lang=/i, 'page language'], [/<title>[^<]+<\/title>/i, 'title'], [/name="viewport"/i, 'mobile viewport'], [/name="description"\s+content="[^"]+"/i, 'meta description'], [/<h1[\s>]/i, 'H1 heading']];
    let placeholders = 0;
    for (const { path, content: h } of pages) {
      const where = path === 'index.html' ? '' : ` (${path})`;
      for (const [re, label] of need) if (!re.test(h)) errors.push(`Missing ${label}${where}`);
      if ((h.match(/<h1[\s>]/gi) || []).length > 1) errors.push(`More than one H1${where}`);
      if (/<img(?![^>]*\balt=)[^>]*>/i.test(h)) errors.push(`Image without alt text${where}`);
      if (/(src|href)="http:\/\//i.test(h)) errors.push(`Insecure http:// link${where}`);
      const ids = new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
      for (const m of h.matchAll(/href="#([^"]+)"/g)) if (!ids.has(m[1])) errors.push(`Broken in-page link #${m[1]}${where}`);
      for (const m of h.matchAll(/href="([^"#:?]+\.html)(?:#[^"]*)?"/g)) if (!paths.has(m[1])) errors.push(`Broken page link ${m[1]}${where}`);
      placeholders += (h.match(/\[Add:/g) || []).length;
    }
    const all = pages.map((f) => f.content).join('\n');
    if (/testimonial|★|5[- ]star|trusted by [\d,]+/i.test(all)) warnings.push('Review-like wording found: confirm it is genuine and supplied by the client');
    if (all.includes('<!-- ai-draft -->')) warnings.push('AI-written text: check every statement with the client');
    if (placeholders) warnings.push(`${placeholders} placeholder(s) still need real content`);
  }
  return { passed: errors.length === 0, errors, warnings, checkedAt: new Date().toISOString() };
}
