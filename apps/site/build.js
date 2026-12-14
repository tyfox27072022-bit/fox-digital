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

const NAV = [['index.html', 'Home'], ['pricing.html', 'Pricing'], ['portfolio.html', 'Work types'], ['faq.html', 'Help'], ['checkout.html', 'Checkout'], ['index.html#quote', 'Get a quote']];
const page = (file, title, description, body, script = '') => writeFileSync(join(out, file), `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | ${esc(name)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#080b09">
${['status.html', '404.html'].includes(file) ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)} | ${esc(name)}">
<meta property="og:description" content="${esc(description)}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="styles.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="wrap bar"><a class="brand" href="index.html" aria-label="${esc(name)} home"><img src="fox-logo.svg" alt="${esc(name)}"></a><nav aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}"${h === file ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav></div></header>
<main id="main">${body}</main>
<footer><div class="wrap">${trader}<p><a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a> · <a href="faq.html">Help and support</a> · No fake reviews: we never write, buy or invent reviews or testimonials.</p></div></footer>
${script ? `<script src="config.js"></script><script src="${script}"></script>` : ''}${analytics}
</body>
</html>
`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['styles.css', 'intake.js', 'status.js', 'checkout.js', 'checkout.html', 'checkout.css', 'hosting.html', 'hosting.css', 'hosting.js']) copyFileSync(join(here, 'assets', f), join(out, f));
copyFileSync(join(root, 'apps/dashboard/icons/fox-mark.svg'), join(out, 'favicon.svg'));
copyFileSync(join(root, 'apps/dashboard/icons/fox-logo.svg'), join(out, 'fox-logo.svg'));
writeFileSync(join(out, 'config.js'), `window.FOX_API = ${JSON.stringify(apiUrl)};\nwindow.FOX_SERVICES = ${JSON.stringify(PUBLIC_SERVICES.map(({code,name,min,monthly,blurb})=>({code,name,min,monthly:!!monthly,blurb})))};\nwindow.FOX_HOSTING_PLANS = ${JSON.stringify(HOSTING_PLANS)};\n`);
writeFileSync(join(out, '_headers'), `/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com https://js.stripe.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${apiUrl} https://cloudflareinsights.com https://api.stripe.com; frame-src https://*.stripe.com; base-uri 'none'; frame-ancestors 'none'\n`);

const cards = (items) => '<div class="grid">' + items.map((s) => '<article class="card"><h3>' + esc(s.name) + '</h3><p class="price">' + priceRange(s) + '</p><p>' + esc(s.blurb) + '</p><a class="button" href="checkout.html?service=' + encodeURIComponent(s.code) + '">Choose service</a></article>').join('') + '</div>';
const opts = (list) => list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
const input = (label, nm, attrs = '') => `<label>${label}<input name="${nm}" ${attrs}></label>`;
const area = (label, nm, attrs = '') => `<label class="full">${label}<textarea name="${nm}" rows="3" ${attrs}></textarea></label>`;

page('index.html', 'Websites and automation for small UK businesses', 'Affordable websites and simple automation for UK small businesses. Written quote first.', `
<section class="hero"><div class="wrap"><h1>Websites and automation for small businesses</h1><p>Clear prices in pounds. A written quote before any work starts.</p><a class="button" href="#quote">Get a quote</a></div></section>
<section><div class="wrap"><h2>What we do</h2>${cards(PUBLIC_SERVICES.filter((s) => ['landing', 'business_site', 'automation', 'care', 'seo'].includes(s.code)))}<p><a href="pricing.html">See all prices</a></p></div></section>
<section class="alt"><div class="wrap"><h2>How it works</h2><ol><li>Send the form.</li><li>You receive a written quote.</li><li>Accept it. Jobs over ${gbp(DEPOSIT_THRESHOLD)} take a ${DEPOSIT_PERCENT}% deposit.</li><li>We build and check the work.</li><li>Handover, with the balance due on delivery.</li></ol></div></section>
<section id="quote"><div class="wrap"><h2>Get a quote</h2>
<form id="intake" novalidate>
${input('Business name *', 'businessName', 'required maxlength="100" autocomplete="organization"')}
${input('Your name', 'contactName', 'maxlength="100" autocomplete="name"')}
${input('Email *', 'email', 'type="email" required maxlength="254" autocomplete="email"')}
<label>Service *<select name="serviceType">${opts([['website', 'Website'], ['landing', 'Landing page'], ['automation', 'Automation'], ['maintenance', 'Site care'], ['other', 'Something else']])}</select></label>
${area('What do you want to achieve? *', 'goals', 'required maxlength="2000"')}
${input('Pages you need (comma separated)', 'pages', 'maxlength="500" placeholder="Home, Services, About, Contact"')}
${input('Colours you like', 'colours', 'maxlength="200" placeholder="black, silver and electric green"')}
${area('Links to sites you like', 'references', 'maxlength="1000"')}
<label>Budget<select name="budget">${opts([['unsure', 'Not sure'], ['under-100', 'Under £100'], ['100-200', '£100–£200'], ['200-350', '£200–£350'], ['350-plus', '£350 or more']])}</select></label>
<label>Timeline<select name="timeline">${opts([['flexible', 'Flexible'], ['2-4-weeks', '2–4 weeks'], ['urgent', 'Urgent (extra fee)']])}</select></label>
<label class="trap" aria-hidden="true">Leave this empty<input name="website_url" tabindex="-1" autocomplete="off"></label>
<label class="check full"><input type="checkbox" name="privacyAccepted" required> I have read the <a href="privacy.html">privacy notice</a> and <a href="terms.html">terms</a>.</label>
<button class="button full" type="submit">Send enquiry</button>
<p class="full small"><strong>Privacy notice:</strong> ${esc(name)} uses these details to prepare your quote and reply to you. They are stored with Cloudflare, not sold, and you can ask for them to be erased. Please do not include passwords or sensitive personal information.</p>
<div id="result" class="full" role="status" aria-live="polite"></div>
</form></div></section>`, 'intake.js');

page('pricing.html', 'Pricing', 'Prices in GBP for websites, automation, care and hosting.', `<section><div class="wrap"><h1>Pricing</h1><p>Each service has a fixed price. What it covers and the expected delivery date are confirmed in your written quote.</p>${cards(PUBLIC_SERVICES)}<h2>Managed website hosting</h2><p>Monthly hosting is available once your website has been built and approved. Your private customer link lets you activate billing and manage your subscription.</p><div class="grid">${HOSTING_PLANS.map((p) => '<article class="card"><h3>' + esc(p.name) + '</h3><p class="price">' + gbp(p.monthly) + '/month</p><p>' + esc(p.description) + '</p><p class="small">One website · billed monthly · cancel through Stripe</p></article>').join('')}</div></div></section>`);
page('payment.html', 'Payment', 'Secure payment for Fox Digital services.', '<section><div class="wrap narrow"><h1>Pay securely</h1><p>Choose the services you need, review your order and pay in the secure checkout embedded on this website.</p><a class="button" href="checkout.html">Continue to checkout</a></div></section>');
page('portfolio.html', 'Sample work types', 'Examples of the kinds of work offered.', `<section><div class="wrap"><h1>Sample work types</h1><p>These describe the kinds of project on offer. They are examples, not past clients.</p><div class="grid">${[['One-page launch site', 'Offer, key details and a contact route.'], ['Small business website', 'Services, about and contact, readable on phones.'], ['Form-to-sheet automation', 'Enquiries logged and flagged for follow-up.'], ['Website refresh', 'Clearer content and layout for an existing site.'], ['Monthly care', 'Checks, backups and small edits.']].map(([t, d]) => `<article class="card"><p class="tag">Sample type</p><h3>${t}</h3><p>${d}</p></article>`).join('')}</div></div></section>`);
page('status.html', 'Your project status', 'Private status page.', `<section><div class="wrap narrow"><h1>Your status</h1><div id="status" aria-live="polite">Loading…</div></div></section>`, 'status.js');

page('faq.html', 'Help and support', 'Common questions about quotes, payment, changes, delivery, cancellation and support.', `<section><div class="wrap narrow"><h1>Help and support</h1>
<h2>How do I start?</h2><p>Send the <a href="index.html#quote">enquiry form</a>, or choose a service in the <a href="checkout.html">checkout</a>.</p>
<h2>How long will it take?</h2><p>It depends on the job. Your written quote gives the expected date. Rush delivery is subject to availability.</p>
<h2>When do I pay?</h2><p>Jobs over ${gbp(DEPOSIT_THRESHOLD)} take a ${DEPOSIT_PERCENT}% deposit, with the balance on delivery.</p>
<h2>Can I ask for changes?</h2><p>One round of reasonable changes is included. Anything further is quoted first. Website customers can review a preview, ask for changes and approve it from their private status link.</p>
<h2>Can I cancel or get a refund?</h2><p>See the cancellation and problem clauses in the <a href="terms.html">terms</a>. Hosting is cancelled through the billing portal on your private hosting page.</p>
<h2>I lost my private link</h2><p>Contact us from the email address you used. We will check it is you and send a new link; the old one stops working.</p>
<h2>Support and complaints</h2><p>Contact ${contact}. Include your business name and invoice number if you have one. Never send passwords or card details.</p></div></section>`);
page('404.html', 'Page not found', 'That page does not exist.', '<section><div class="wrap narrow"><h1>Page not found</h1><p><a href="/">Go to the home page</a></p></div></section>');
const siteUrl = (cfg.siteUrl || '').replace(/\/$/, '');
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nDisallow: /app/\n${siteUrl ? `Sitemap: ${siteUrl}/sitemap.xml\n` : ''}`);
if (siteUrl) writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'pricing', 'portfolio', 'faq', 'privacy', 'terms'].map((p) => `<url><loc>${esc(siteUrl)}/${p}</loc></url>`).join('')}</urlset>\n`);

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
<li><strong>Reviews.</strong> No fake, paid or invented reviews, ever.</li></ol></div></section>`);

console.log(`Site built to apps/site/dist (API: ${apiUrl || 'same origin'})`);
if (missing.length) console.warn(`WARNING: set ${missing.join(', ')} in site.config.json before publishing.`);
