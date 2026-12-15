// Static public site generator. Prices come from packages/shared/pricing.js.
// Settings come from site.config.json (public details only) and the API_URL environment variable.
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SERVICES, HOSTING_PLANS, priceRange, gbp, DEPOSIT_THRESHOLD, DEPOSIT_PERCENT, PAYMENT_METHODS } from '../../packages/shared/pricing.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const out = join(here, 'dist');
const cfgPath = join(root, 'site.config.json');
const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : {};
const apiUrl = (process.env.API_URL ?? cfg.apiUrl ?? '').replace(/\/$/, '');
const paymentLinks = cfg.paymentLinks || {};
// Public catalogue only. Legacy Discord projects remain supported in the owner dashboard/API.
const PUBLIC_SERVICES = SERVICES.filter((s) => !['discord', 'discord_flows'].includes(s.code));
const name = cfg.businessName || 'Fox Digital';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const missing = ['legalName', 'businessAddress', 'contactEmail'].filter((k) => !cfg[k]);
const phone = cfg.contactPhone ? ` Phone: <a href="tel:${esc(String(cfg.contactPhone).replace(/[^+\d]/g, ''))}">${esc(cfg.contactPhone)}</a>.` : '';

const trader = missing.length
  ? '<p class="warning">Trader details not yet configured. Do not publish this site until they are.</p>'
  : `<p>${esc(name)} is a trading name of ${esc(cfg.legalName)}, ${esc(cfg.businessAddress)}. Email: <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>.${phone}</p>`;
const contact = cfg.contactEmail ? `<a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>` : 'the enquiry form';
const analytics = cfg.cloudflareAnalyticsToken ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${esc(JSON.stringify({ token: cfg.cloudflareAnalyticsToken })).replace(/&#34;/g, '"')}'></script>` : '';

const NAV = [['pricing.html', 'Services &amp; prices'], ['about.html', 'About us'], ['faq.html', 'Help'], ['index.html#quote', 'Get a quote', 'cta']];
const header = (file) => `<a class="skip" href="#main">Skip to content</a>
<header><div class="wrap bar"><a class="brand" href="index.html" aria-label="${esc(name)} home"><img src="fox-logo.svg" alt="${esc(name)}" width="184" height="46"></a><nav aria-label="Main">${NAV.map(([h, t, c]) => `<a href="${h}"${c ? ` class="${c}"` : ''}${h === file ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav></div></header>`;
const footer = () => `<footer><div class="wrap">${missing.length ? trader : `<p>${esc(name)} · ${contact}</p>`}<p><a href="about.html">About us</a> · <a href="faq.html">Help</a> · <a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a> · <a href="terms.html#business-details">Business details</a></p></div></footer>`;
const page = (file, title, description, body, script = '') => writeFileSync(join(out, file), `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | ${esc(name)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#ffffff">
${['status.html', '404.html'].includes(file) ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)} | ${esc(name)}">
<meta property="og:description" content="${esc(description)}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="styles.css">
</head>
<body>
${header(file)}
<main id="main">${body}</main>
${footer()}
${script ? `<script src="config.js"></script><script src="${script}"></script>` : ''}${analytics}
</body>
</html>
`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['styles.css', 'intake.js', 'status.js', 'checkout.js', 'checkout.css', 'hosting.css', 'hosting.js', ...['hero', 'website', 'automation', 'marketing', 'care', 'about'].map((a) => `art-${a}.svg`)]) copyFileSync(join(here, 'assets', f), join(out, f));
copyFileSync(join(root, 'apps/dashboard/icons/fox-mark.svg'), join(out, 'favicon.svg'));
// The dashboard logo uses silver lettering, which is hard to read on the white public site.
writeFileSync(join(out, 'fox-logo.svg'), readFileSync(join(root, 'apps/dashboard/icons/fox-logo.svg'), 'utf8').replaceAll('#c9d0cb', '#202d24'));
for (const f of ['checkout.html', 'hosting.html']) writeFileSync(join(out, f), readFileSync(join(here, 'assets', f), 'utf8').replace('<!--header-->', () => header(f)).replace('<!--footer-->', () => footer()));
// Old pages that no longer exist.
writeFileSync(join(out, '_redirects'), '/portfolio /about 301\n/portfolio.html /about 301\n/payment /checkout 301\n/payment.html /checkout 301\n');
writeFileSync(join(out, 'config.js'), `window.FOX_API = ${JSON.stringify(apiUrl)};\nwindow.FOX_SERVICES = ${JSON.stringify(PUBLIC_SERVICES.map(({code,name,min,monthly,blurb})=>({code,name,min,monthly:!!monthly,blurb})))};\nwindow.FOX_HOSTING_PLANS = ${JSON.stringify(HOSTING_PLANS)};\n`);
writeFileSync(join(out, '_headers'), `/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com https://js.stripe.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${apiUrl} https://cloudflareinsights.com https://api.stripe.com; frame-src https://*.stripe.com; base-uri 'none'; frame-ancestors 'none'\n`);

const ART = { website: 'website', automation: 'automation', marketing: 'marketing', branding: 'marketing' };
const cards = (items) => '<div class="grid">' + items.map((s) => '<article class="card"><img class="art" src="art-' + (ART[s.type] || 'care') + '.svg" alt="" width="400" height="180" loading="lazy"><h3>' + esc(s.name) + '</h3><p class="price">' + priceRange(s) + '</p><p>' + esc(s.blurb) + '</p><a class="button" href="checkout.html?service=' + encodeURIComponent(s.code) + '">Order now</a></article>').join('') + '</div>';
const opts = (list) => list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
const input = (label, nm, attrs = '') => `<label>${label}<input name="${nm}" ${attrs}></label>`;
const area = (label, nm, attrs = '') => `<label class="full">${label}<textarea name="${nm}" rows="3" ${attrs}></textarea></label>`;

const pick = (codes) => codes.map((c) => PUBLIC_SERVICES.find((s) => s.code === c)).filter(Boolean);
const steps = (items) => '<ol class="steps">' + items.map(([t, d]) => `<li><strong>${t}</strong><span>${d}</span></li>`).join('') + '</ol>';
const HOW = [['Choose a service', 'Pick one from the list, or tell us what you need using the short form.'], ['Order or get a quote', 'Pay online at the fixed price, or ask for a written quote first.'], ['We build and check it', `Jobs over ${gbp(DEPOSIT_THRESHOLD)} take a ${DEPOSIT_PERCENT}% deposit first.`], ['Handover', 'One round of reasonable changes is included.']];

page('index.html', 'Websites and automation for small UK businesses', 'Affordable websites and simple automation for UK small businesses. Fixed prices.', `
<section class="hero"><div class="wrap split"><div><p class="eyebrow">For UK small businesses</p><h1>Websites and automation, at clear prices</h1><p class="lede">Fixed prices in pounds. Order online, or ask for a written quote first.</p><p class="actions"><a class="button" href="#quote">Get a quote</a><a class="button secondary" href="pricing.html">See prices</a></p></div><img src="art-hero.svg" alt="" width="520" height="400"></div></section>
<section class="alt"><div class="wrap"><h2>Popular services</h2>${cards(pick(['landing', 'starter_site', 'business_site', 'refresh', 'automation', 'care']))}<p class="more"><a href="pricing.html">See all services and prices →</a></p></div></section>
<section><div class="wrap"><h2>How it works</h2>${steps(HOW)}</div></section>
<section class="alt" id="quote"><div class="wrap narrow"><h2>Get a quote</h2><p>Fields marked * are needed. Everything else is optional.</p>
<form id="intake" class="panel" novalidate>
${input('Business name *', 'businessName', 'required maxlength="100" autocomplete="organization"')}
${input('Your name', 'contactName', 'maxlength="100" autocomplete="name"')}
${input('Email *', 'email', 'type="email" required maxlength="254" autocomplete="email"')}
<label>Service *<select name="serviceType">${opts([['website', 'Website'], ['landing', 'Landing page'], ['automation', 'Automation'], ['maintenance', 'Site care'], ['other', 'Something else']])}</select></label>
${area('What do you want to achieve? *', 'goals', 'required maxlength="2000"')}
<details class="full"><summary>Add more detail (optional)</summary><div class="fields">
${input('Pages you need', 'pages', 'maxlength="500" placeholder="Home, Services, About, Contact"')}
${input('Colours you like', 'colours', 'maxlength="200" placeholder="black, silver and green"')}
${area('Links to sites you like', 'references', 'maxlength="1000"')}
<label>Budget<select name="budget">${opts([['unsure', 'Not sure'], ['under-100', 'Under £100'], ['100-200', '£100–£200'], ['200-350', '£200–£350'], ['350-plus', '£350 or more']])}</select></label>
<label>Timeline<select name="timeline">${opts([['flexible', 'Flexible'], ['2-4-weeks', '2–4 weeks'], ['urgent', 'Urgent (extra fee)']])}</select></label>
</div></details>
<label class="trap" aria-hidden="true">Leave this empty<input name="website_url" tabindex="-1" autocomplete="off"></label>
<label class="check full"><input type="checkbox" name="privacyAccepted" required> <span>I have read the <a href="privacy.html">privacy notice</a> and <a href="terms.html">terms</a>.</span></label>
<button class="button full" type="submit">Send enquiry</button>
<p class="full small">${esc(name)} uses these details to prepare your quote and reply to you. They are stored with Cloudflare, not sold, and you can ask for them to be erased. Please do not include passwords or sensitive personal information.</p>
<div id="result" class="full" role="status" aria-live="polite"></div>
</form></div></section>`, 'intake.js');

const GROUPS = [['websites', 'Websites', ['website']], ['automation', 'Automation', ['automation']], ['marketing', 'Marketing and branding', ['marketing', 'branding']], ['extras', 'Care and extras', ['maintenance', 'addon', 'digital']]];
const grouped = GROUPS.map(([id, title, types]) => [id, title, PUBLIC_SERVICES.filter((s) => types.includes(s.type))]);
page('pricing.html', 'Services and prices', 'Prices in GBP for websites, automation, care and hosting.', `<section class="intro"><div class="wrap"><h1>Services and prices</h1><p class="lede">Each service has a fixed price. Order online, or <a href="index.html#quote">ask for a written quote</a> first.</p><p class="jump">${[...grouped, ['hosting', 'Hosting']].map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</p></div></section>
${grouped.map(([id, title, list]) => `<section class="group" id="${id}"><div class="wrap"><h2>${title}</h2>${cards(list)}</div></section>`).join('')}
<section class="group alt" id="hosting"><div class="wrap"><h2>Website hosting</h2><p>Monthly hosting is available once your website has been built and approved. Your private customer link lets you start and manage your subscription.</p><div class="grid">${HOSTING_PLANS.map((p) => '<article class="card"><h3>' + esc(p.name) + '</h3><p class="price">' + gbp(p.monthly) + '/month</p><p>' + esc(p.description) + '</p><p class="small">One website · billed monthly · cancel through Stripe</p></article>').join('')}</div></div></section>`);

page('about.html', 'About us', 'Fox Digital is a one-person UK business making websites and simple automation for small businesses.', `<section class="intro"><div class="wrap split"><div><h1>About us</h1><p class="lede">${esc(name)} is a one-person UK business that builds websites and simple automation for small businesses.</p></div><img src="art-about.svg" alt="" width="400" height="280"></div></section>
<section><div class="wrap narrow"><h2>What we do</h2><p>We make new websites, refresh old ones, automate repetitive tasks and look after sites once they are live. We also help with the basics around them, such as branding, search setup and email.</p>
<h2>What you can expect</h2><ul class="ticks"><li><strong>Price first.</strong> You see the price before you pay, and can ask for a written quote.</li><li><strong>Changes included.</strong> One round of reasonable changes comes with each job.</li><li><strong>It is yours.</strong> Once paid in full, the finished work made for you belongs to you.</li><li><strong>Safe with your accounts.</strong> We never ask you to send passwords.</li><li><strong>Honest.</strong> No fake reviews, and no promises about search rankings or sales.</li></ul>
<p class="actions"><a class="button" href="index.html#quote">Get a quote</a><a class="button secondary" href="pricing.html">See prices</a></p></div></section>`);

page('status.html', 'Your project status', 'Private status page.', `<section><div class="wrap narrow"><h1>Your status</h1><div id="status" aria-live="polite">Loading…</div></div></section>`, 'status.js');

page('faq.html', 'Help and support', 'Common questions about quotes, payment, changes, delivery, cancellation and support.', `<section><div class="wrap narrow"><h1>Help and support</h1>
<h2>How do I start?</h2><p>Send the <a href="index.html#quote">enquiry form</a>, or <a href="checkout.html">order online</a>.</p>
<h2>How long will it take?</h2><p>It depends on the job. Your written quote gives the expected date. Rush delivery is subject to availability.</p>
<h2>When do I pay?</h2><p>Jobs over ${gbp(DEPOSIT_THRESHOLD)} take a ${DEPOSIT_PERCENT}% deposit, with the balance on delivery.</p>
<h2>Can I ask for changes?</h2><p>One round of reasonable changes is included. Anything further is quoted first. Website customers can review a preview, ask for changes and approve it from their private status link.</p>
<h2>Can I cancel or get a refund?</h2><p>See the cancellation and problem clauses in the <a href="terms.html">terms</a>. Hosting is cancelled through the billing portal on your private hosting page.</p>
<h2>I lost my private link</h2><p>Contact us from the email address you used. We will check it is you and send a new link; the old one stops working.</p>
<h2>Support and complaints</h2><p>Contact ${contact}. Include your business name and invoice number if you have one. Never send passwords or card details.</p></div></section>`);
page('404.html', 'Page not found', 'That page does not exist.', '<section><div class="wrap narrow"><h1>Page not found</h1><p><a href="/">Go to the home page</a></p></div></section>');
const siteUrl = (cfg.siteUrl || '').replace(/\/$/, '');
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nDisallow: /app/\n${siteUrl ? `Sitemap: ${siteUrl}/sitemap.xml\n` : ''}`);
if (siteUrl) writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'pricing', 'about', 'faq', 'privacy', 'terms'].map((p) => `<url><loc>${esc(siteUrl)}/${p}</loc></url>`).join('')}</urlset>\n`);

page('privacy.html', 'Privacy', 'How your data is used.', `<section><div class="wrap narrow"><h1>Privacy</h1>
<h2>Who we are</h2>${trader}
<h2>What we collect</h2><p>The details you type into the enquiry form, messages about your project, and invoice and payment records. A one-way hash of your IP address is kept to limit spam.</p>
<h2>Why, and our lawful basis</h2><p>To quote and carry out work you ask for (contract, or steps before a contract), to keep financial records (legal obligation) and to protect the service (legitimate interests).</p>
<h2>Where it is held and AI assistance</h2><p>Enquiry and project data is stored on Cloudflare services, which may process data outside the UK under Cloudflare's data protection terms. Payment providers handle payments under their own policies. AI inference is disabled in the current production configuration. Routine operations use application rules and templates and do not send enquiry content to an AI model. If an AI provider is enabled in a future release, the owner must first review and approve its pricing, data-processing terms and the exact information sent; this privacy notice must be updated before that processing begins. Do not submit passwords, payment-card details or other sensitive information. Your data is not sold.</p>
<h2>How long</h2><p>Enquiries that do not become work: up to 12 months. Financial records: as long as tax law requires.</p>
<h2>Cookies</h2><p>This site sets no tracking cookies.${cfg.cloudflareAnalyticsToken ? ' It uses Cloudflare Web Analytics, which is cookie-free.' : ''}</p>
<h2>Your rights</h2><p>You can ask to see, correct or erase your data, or object to its use. Contact ${contact}. You can also complain to the Information Commissioner’s Office (ico.org.uk).</p></div></section>`);

page('terms.html', 'Terms', 'Short terms and conditions.', `<section><div class="wrap narrow"><h1>Terms</h1><ol>
<li><strong>Quotes.</strong> Valid for 30 days. Work covers only what the quote describes.</li>
<li><strong>Payment.</strong> Over ${gbp(DEPOSIT_THRESHOLD)}: ${DEPOSIT_PERCENT}% deposit and ${100 - DEPOSIT_PERCENT}% on delivery. Invoices are due within 7 days.</li>
<li><strong>Your material.</strong> You confirm you may use any text, images and logos you supply.</li>
<li><strong>Changes.</strong> One round of reasonable changes is included. Extra work is quoted first.</li>
<li><strong>Ownership.</strong> Once paid in full, the finished work made for you is yours. Third-party tools keep their own terms.</li>
<li><strong>Accounts.</strong> Domains and third-party accounts should be in your name. Never send us passwords.</li>\n<li><strong>Managed hosting.</strong> Hosting plans renew monthly until cancelled through the secure Stripe billing portal. If a renewal payment fails, we allow up to 7 days to update the payment method; hosting may then be suspended until payment succeeds. Domain registration and third-party service fees are separate. Custom domains must be attached to the Fox Digital Cloudflare Worker before activation.</li>
<li><strong>Third parties.</strong> We cannot guarantee free services, search rankings or sales results.</li>
<li><strong>Cancellation.</strong> If you are a consumer, you may have a 14-day cancellation right. If you ask us to start sooner, you pay for work done. Deposits are refunded less work done.</li>
<li><strong>Problems.</strong> Tell us within 14 days of delivery and we will fix faults in our work. Your statutory rights are not affected.</li>
<li><strong>Law.</strong> The law of the part of the UK where the business is established applies. Consumers keep their local rights.</li>
<li><strong>Reviews.</strong> No fake, paid or invented reviews, ever.</li></ol><h2 id="business-details">Business details</h2>${trader}</div></section>`);

console.log(`Site built to apps/site/dist (API: ${apiUrl || 'same origin'})`);
if (missing.length) console.warn(`WARNING: set ${missing.join(', ')} in site.config.json before publishing.`);
