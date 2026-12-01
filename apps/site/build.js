// Static public site generator. Prices come from packages/shared/pricing.js.
// Settings come from site.config.json (public details only) and the API_URL environment variable.
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SERVICES, priceRange, gbp, DEPOSIT_THRESHOLD, DEPOSIT_PERCENT, PAYMENT_METHODS } from '../../packages/shared/pricing.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const out = join(here, 'dist');
const cfgPath = join(root, 'site.config.json');
const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : {};
const apiUrl = (process.env.API_URL ?? cfg.apiUrl ?? '').replace(/\/$/, '');
const paymentLinks = cfg.paymentLinks || {};
const name = cfg.businessName || 'Fox Digital';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const missing = ['legalName', 'businessAddress', 'contactEmail'].filter((k) => !cfg[k]);

const trader = missing.length
  ? '<p class="warning">Trader details not yet configured. Do not publish this site until they are.</p>'
  : `<p>${esc(name)} is a trading name of ${esc(cfg.legalName)}, ${esc(cfg.businessAddress)}. Email: <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a></p>`;
const contact = cfg.contactEmail ? `<a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>` : 'the enquiry form';
const analytics = cfg.cloudflareAnalyticsToken ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${esc(JSON.stringify({ token: cfg.cloudflareAnalyticsToken })).replace(/&#34;/g, '"')}'></script>` : '';

const NAV = [['index.html', 'Home'], ['pricing.html', 'Pricing'], ['portfolio.html', 'Work types'], ['checkout.html', 'Checkout'], ['index.html#quote', 'Get a quote']];
const page = (file, title, description, body, script = '') => writeFileSync(join(out, file), `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | ${esc(name)}</title>
<meta name="description" content="${esc(description)}">
${file === 'status.html' ? '<meta name="robots" content="noindex">' : ''}
<link rel="stylesheet" href="styles.css">
</head>
<body>
<header><div class="wrap bar"><a class="brand" href="index.html">${esc(name)}</a><nav aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</nav></div></header>
<main>${body}</main>
<footer><div class="wrap">${trader}<p><a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a> · No fake reviews: we never write, buy or invent reviews or testimonials.</p></div></footer>
${script ? `<script src="config.js"></script><script src="${script}"></script>` : ''}${analytics}
</body>
</html>
`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['styles.css', 'intake.js', 'status.js', 'checkout.js', 'checkout.html', 'checkout.css']) copyFileSync(join(here, 'assets', f), join(out, f));
writeFileSync(join(out, 'config.js'), `window.FOX_API = ${JSON.stringify(apiUrl)};\nwindow.FOX_SERVICES = ${JSON.stringify(SERVICES.map(({code,name,min,monthly,blurb})=>({code,name,min,monthly:!!monthly,blurb})))};\n`);
writeFileSync(join(out, '_headers'), `/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${apiUrl} https://cloudflareinsights.com https://api.stripe.com; frame-src https://*.stripe.com; script-src 'self' https://js.stripe.com https://static.cloudflareinsights.com; base-uri 'none'; frame-ancestors 'none'\n`);

const cards = (items) => `<div class="grid">${items.map((s) => { const href = paymentLinks[s.code]; const label = ['business_site', 'refresh'].includes(s.code) ? 'Pay 50% deposit' : s.monthly ? 'Start monthly care' : 'Pay securely'; return `<article class="card"><h3>${esc(s.name)}</h3><p class="price">${priceRange(s)}</p><p>${esc(s.blurb)}</p>${href ? `<a class="button" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : ''}</article>`; }).join('')}</div>`;
const opts = (list) => list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
const input = (label, nm, attrs = '') => `<label>${label}<input name="${nm}" ${attrs}></label>`;
const area = (label, nm, attrs = '') => `<label class="full">${label}<textarea name="${nm}" rows="3" ${attrs}></textarea></label>`;

page('index.html', 'Websites, Discord setup and automation for small UK businesses', 'Affordable websites, Discord servers and simple automation for UK small businesses. Written quote first.', `
<section class="hero"><div class="wrap"><h1>Websites, Discord and automation for small businesses</h1><p>Clear prices in pounds. A written quote before any work starts.</p><a class="button" href="#quote">Get a quote</a></div></section>
<section><div class="wrap"><h2>What we do</h2>${cards(SERVICES.filter((s) => ['landing', 'business_site', 'discord', 'automation', 'care', 'seo'].includes(s.code)))}<p><a href="pricing.html">See all prices</a></p></div></section>
<section class="alt"><div class="wrap"><h2>How it works</h2><ol><li>Send the form.</li><li>You receive a written quote.</li><li>Accept it. Jobs over ${gbp(DEPOSIT_THRESHOLD)} take a ${DEPOSIT_PERCENT}% deposit.</li><li>We build and check the work.</li><li>Handover, with the balance due on delivery.</li></ol></div></section>
<section id="quote"><div class="wrap"><h2>Get a quote</h2>
<form id="intake" novalidate>
${input('Business name *', 'businessName', 'required maxlength="100" autocomplete="organization"')}
${input('Your name', 'contactName', 'maxlength="100" autocomplete="name"')}
${input('Email *', 'email', 'type="email" required maxlength="254" autocomplete="email"')}
<label>Service *<select name="serviceType">${opts([['website', 'Website'], ['landing', 'Landing page'], ['discord', 'Discord setup'], ['automation', 'Automation'], ['maintenance', 'Site care'], ['other', 'Something else']])}</select></label>
${area('What do you want to achieve? *', 'goals', 'required maxlength="2000"')}
${input('Pages you need (comma separated)', 'pages', 'maxlength="500" placeholder="Home, Services, About, Contact"')}
${input('Colours you like', 'colours', 'maxlength="200" placeholder="navy and orange"')}
${area('Links to sites you like', 'references', 'maxlength="1000"')}
${area('Discord needs (if relevant)', 'discordNeeds', 'maxlength="1000"')}
<label>Budget<select name="budget">${opts([['unsure', 'Not sure'], ['under-100', 'Under £100'], ['100-200', '£100–£200'], ['200-350', '£200–£350'], ['350-plus', '£350 or more']])}</select></label>
<label>Timeline<select name="timeline">${opts([['flexible', 'Flexible'], ['2-4-weeks', '2–4 weeks'], ['urgent', 'Urgent (extra fee)']])}</select></label>
<label class="trap" aria-hidden="true">Leave this empty<input name="website_url" tabindex="-1" autocomplete="off"></label>
<label class="check full"><input type="checkbox" name="privacyAccepted" required> I have read the <a href="privacy.html">privacy notice</a> and <a href="terms.html">terms</a>.</label>
<button class="button full" type="submit">Send enquiry</button>
<p class="full small"><strong>Privacy notice:</strong> ${esc(name)} uses these details to prepare your quote and reply to you. They are stored with Cloudflare, not sold, and you can ask for them to be erased. Please do not include passwords or sensitive personal information.</p>
<div id="result" class="full" role="status" aria-live="polite"></div>
</form></div></section>`, 'intake.js');

page('pricing.html', 'Pricing', 'Prices in GBP for websites, Discord setup, automation and care.', `<section><div class="wrap"><h1>Pricing</h1><p>The final figure within each range depends on size and is confirmed in your written quote.</p>${cards(SERVICES)}</div></section>`);
page('payment.html', 'Payment', 'Secure payment for Fox Digital services.', `<section><div class="wrap narrow"><h1>Secure payment</h1><p>Choose the service from your written quote and use its matching secure Stripe checkout link below. Do not pay for work you have not agreed with Fox Digital.</p><ul>${SERVICES.map((s) => { const href = paymentLinks[s.code]; if (!href) return ''; const label = ['business_site', 'refresh'].includes(s.code) ? 'Pay 50% deposit' : s.monthly ? 'Start monthly care' : 'Pay securely'; return `<li><strong>${esc(s.name)}</strong> — ${priceRange(s)} · <a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a></li>`; }).join('')}</ul><p>Business Website and Website Refresh checkout links collect the 50% deposit. The remaining balance is invoiced separately. Other projects over £150 follow the same deposit rule and require an individually issued invoice or payment request.</p><p>Website Care is a recurring monthly subscription. Cancel it by contacting Fox Digital before the next renewal.</p><p>Prices are fixed as listed. Stripe displays the amount before you confirm payment.</p><p>For bank transfer or invoice questions, contact ${contact}.</p></div></section>`);
page('portfolio.html', 'Sample work types', 'Examples of the kinds of work offered.', `<section><div class="wrap"><h1>Sample work types</h1><p>These describe the kinds of project on offer. They are examples, not past clients.</p><div class="grid">${[['One-page launch site', 'Offer, key details and a contact route.'], ['Small business website', 'Services, about and contact, readable on phones.'], ['Community Discord', 'Welcome area, support channels, roles and permissions.'], ['Form-to-sheet automation', 'Enquiries logged and flagged for follow-up.'], ['Website refresh', 'Clearer content and layout for an existing site.'], ['Monthly care', 'Checks, backups and small edits.']].map(([t, d]) => `<article class="card"><p class="tag">Sample type</p><h3>${t}</h3><p>${d}</p></article>`).join('')}</div></div></section>`);
page('status.html', 'Your project status', 'Private status page.', `<section><div class="wrap narrow"><h1>Your status</h1><div id="status" aria-live="polite">Loading…</div></div></section>`, 'status.js');

page('privacy.html', 'Privacy', 'How your data is used.', `<section><div class="wrap narrow"><h1>Privacy</h1>
<h2>Who we are</h2>${trader}
<h2>What we collect</h2><p>The details you type into the enquiry form, messages about your project, and invoice and payment records. A one-way hash of your IP address is kept to limit spam.</p>
<h2>Why, and our lawful basis</h2><p>To quote and carry out work you ask for (contract, or steps before a contract), to keep financial records (legal obligation) and to protect the service (legitimate interests).</p>
<h2>Where it is held</h2><p>On Cloudflare services, which may process data outside the UK under their data protection terms. Payment providers handle payments under their own policies. Enquiry details may be processed by an AI model on Cloudflare (Workers AI) to help draft quotes, replies and website text, which a person reviews. Your data is not sold.</p>
<h2>How long</h2><p>Enquiries that do not become work: up to 12 months. Financial records: as long as tax law requires.</p>
<h2>Cookies</h2><p>This site sets no tracking cookies.${cfg.cloudflareAnalyticsToken ? ' It uses Cloudflare Web Analytics, which is cookie-free.' : ''}</p>
<h2>Your rights</h2><p>You can ask to see, correct or erase your data, or object to its use. Contact ${contact}. You can also complain to the Information Commissioner’s Office (ico.org.uk).</p></div></section>`);

page('terms.html', 'Terms', 'Short terms and conditions.', `<section><div class="wrap narrow"><h1>Terms</h1><ol>
<li><strong>Quotes.</strong> Valid for 30 days. Work covers only what the quote describes.</li>
<li><strong>Payment.</strong> Over ${gbp(DEPOSIT_THRESHOLD)}: ${DEPOSIT_PERCENT}% deposit and ${100 - DEPOSIT_PERCENT}% on delivery. Invoices are due within 7 days.</li>
<li><strong>Your material.</strong> You confirm you may use any text, images and logos you supply.</li>
<li><strong>Changes.</strong> One round of reasonable changes is included. Extra work is quoted first.</li>
<li><strong>Ownership.</strong> Once paid in full, the finished work made for you is yours. Third-party tools keep their own terms.</li>
<li><strong>Accounts.</strong> Domains, hosting and servers should be in your name. Never send us passwords.</li>
<li><strong>Third parties.</strong> We cannot guarantee free services, search rankings or sales results.</li>
<li><strong>Cancellation.</strong> If you are a consumer, you may have a 14-day cancellation right. If you ask us to start sooner, you pay for work done. Deposits are refunded less work done.</li>
<li><strong>Problems.</strong> Tell us within 14 days of delivery and we will fix faults in our work. Your statutory rights are not affected.</li>
<li><strong>Law.</strong> The law of the part of the UK where the business is established applies. Consumers keep their local rights.</li>
<li><strong>Reviews.</strong> No fake, paid or invented reviews, ever.</li></ol></div></section>`);

console.log(`Site built to apps/site/dist (API: ${apiUrl || 'same origin'})`);
if (missing.length) console.warn(`WARNING: set ${missing.join(', ')} in site.config.json before publishing.`);
