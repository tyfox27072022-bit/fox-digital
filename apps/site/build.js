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
const name = cfg.businessName || 'Fox Digital';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const defaultSiteUrl = 'https://fox-digital.quinnlanfox20.workers.dev';
const siteUrl = (() => {
  try {
    const url = new URL(cfg.siteUrl || defaultSiteUrl);
    return url.protocol === 'https:' ? url.origin : new URL(defaultSiteUrl).origin;
  } catch { return new URL(defaultSiteUrl).origin; }
})();
const canonicalUrl = (file) => `${siteUrl}/${file === 'index.html' ? '' : file}`;
const missing = ['legalName', 'businessAddress', 'contactEmail'].filter((k) => !cfg[k]);

const trader = missing.length
  ? '<p class="warning">Trader details not yet configured. Do not publish this site until they are.</p>'
  : `<p>${esc(name)} is a trading name of ${esc(cfg.legalName)}, ${esc(cfg.businessAddress)}. Email: <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a></p>`;
const contact = cfg.contactEmail ? `<a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>` : 'the enquiry form';
const analytics = cfg.cloudflareAnalyticsToken ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${esc(JSON.stringify({ token: cfg.cloudflareAnalyticsToken })).replace(/&#34;/g, '"')}'></script>` : '';
const verification = typeof cfg.googleSiteVerification === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(cfg.googleSiteVerification)
  ? `<meta name="google-site-verification" content="${esc(cfg.googleSiteVerification)}">` : '';
const structuredData = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name,
  url: `${siteUrl}/`,
  logo: `${siteUrl}/fox-digital-logo.svg`,
  description: 'Affordable websites, Discord setup and simple automation for small UK businesses.',
  areaServed: { '@type': 'Country', name: 'United Kingdom' },
}).replace(/</g, '\\u003c');

const NAV = [['index.html', 'Home'], ['pricing.html', 'Pricing'], ['portfolio.html', 'Work types'], ['payment.html', 'Payment'], ['account.html', 'Account'], ['index.html#quote', 'Get a quote']];
const page = (file, title, description, body, script = '') => writeFileSync(join(out, file), `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | ${esc(name)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonicalUrl(file))}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)} | ${esc(name)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonicalUrl(file))}">
<meta property="og:image" content="${esc(siteUrl)}/fox-digital-logo.svg">
<meta name="twitter:card" content="summary">
${['status.html', 'account.html', 'checkout.html'].includes(file) ? '<meta name="robots" content="noindex, nofollow">' : ''}
${file === 'index.html' ? `<script type="application/ld+json">${structuredData}</script>${verification}` : ''}
<link rel="stylesheet" href="styles.css">
</head>
<body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header><div class="wrap bar"><a class="brand" href="index.html"><img class="brand-mark" src="fox-digital-mark.svg" alt=""><span class="brand-copy"><strong>${esc(name)}</strong><small>Websites · automation · digital setup</small></span></a><nav aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</nav></div></header>
<main id="main-content">${body}</main>
<footer><div class="wrap">${trader}<p><a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a> · No fake reviews: we never write, buy or invent reviews or testimonials.</p></div></footer>
${script ? `<script src="config.js"></script><script src="${script}"></script>` : file === 'payment.html' ? '<script src="payment.js"></script>' : ''}${analytics}
</body>
</html>
`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ['styles.css', 'intake.js', 'status.js', 'payment.js', 'account.js', 'checkout.js', 'fox-digital-mark.svg', 'fox-digital-logo.svg', 'fox-digital-logo-dark.svg']) copyFileSync(join(here, 'assets', f), join(out, f));
writeFileSync(join(out, 'config.js'), `window.FOX_API = ${JSON.stringify(apiUrl)};\n`);
writeFileSync(join(out, '_headers'), `/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Cross-Origin-Resource-Policy: same-origin\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Strict-Transport-Security: max-age=31536000\n  Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${apiUrl} https://cloudflareinsights.com; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'\n\n/app/*\n  X-Robots-Tag: noindex, nofollow\n\n/status.html\n  X-Robots-Tag: noindex, nofollow\n`);

writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${siteUrl}/sitemap.xml\n`);
const sitemapPages = ['index.html', 'pricing.html', 'portfolio.html', 'payment.html'];
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapPages.map((file) => `  <url><loc>${esc(canonicalUrl(file))}</loc></url>`).join('\n')}\n</urlset>\n`);

const cards = (items) => `<div class="grid">${items.map((s, i) => `<article class="card service-card"><span class="card-number" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><div><h3>${esc(s.name)}</h3><p>${esc(s.blurb)}</p><p class="price">${priceRange(s)}</p></div></article>`).join('')}</div>`;
const opts = (list) => list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
const input = (label, nm, attrs = '') => `<label>${label}<input name="${nm}" ${attrs}></label>`;
const area = (label, nm, attrs = '') => `<label class="full">${label}<textarea name="${nm}" rows="3" ${attrs}></textarea></label>`;

page('index.html', 'Websites, Discord setup and automation for small UK businesses', 'Affordable websites, Discord servers and simple automation for UK small businesses. Written quote first.', `
<section class="hero"><div class="wrap hero-layout"><div class="hero-copy"><p class="eyebrow">Small business websites, made straightforward</p><h1>A sharper online presence starts here.</h1><p class="hero-lede">Websites, Discord setup and practical automation for small UK businesses. Clear prices, direct communication and a written quote before work begins.</p><div class="hero-actions"><a class="button" href="#quote">Tell us what you need <span aria-hidden="true">↗</span></a><a class="text-link" href="pricing.html">Explore services <span aria-hidden="true">→</span></a></div><div class="hero-notes"><span><b aria-hidden="true">✓</b> Quote before work starts</span><span><b aria-hidden="true">✓</b> Clear prices in pounds</span></div></div><div class="hero-art" aria-hidden="true"><div class="art-glow"></div><div class="art-window"><div class="window-top"><i></i><i></i><i></i><span>your business, online</span></div><div class="window-content"><div class="art-tag">FOX DIGITAL · 01</div><div class="art-title">A clearer<br>way forward.</div><div class="art-line"></div><div class="art-bottom"><span>Thoughtful design</span><span class="art-orbit">↗</span></div></div></div><div class="art-chip chip-top"><span class="chip-icon">✳</span><span><b>Built around you</b><small>Clear, practical digital help</small></span></div><div class="art-chip chip-bottom"><span class="chip-status"></span><span><b>Ready for the next step</b><small>Let’s plan your project</small></span></div></div></div></section>
<section class="services-section"><div class="wrap"><div class="section-heading"><div><p class="eyebrow">What we can help with</p><h2>Digital work that gets to the point.</h2></div><a class="text-link" href="pricing.html">View all pricing <span aria-hidden="true">→</span></a></div>${cards(SERVICES.filter((s) => ['landing', 'business_site', 'discord', 'automation', 'care', 'seo'].includes(s.code)))}</div></section>
<section class="process-section"><div class="wrap"><div class="section-heading section-heading-light"><div><p class="eyebrow">A simple process</p><h2>Know what happens next.</h2></div><p class="section-intro">No guesswork. We keep the steps clear from your first message to handover.</p></div><div class="process-grid"><article><span>01</span><h3>Tell us the goal</h3><p>Share what you want to build or improve.</p></article><article><span>02</span><h3>Review the quote</h3><p>Get the scope, price and timing in writing.</p></article><article><span>03</span><h3>Build and review</h3><p>We create the agreed work and check it with you.</p></article><article><span>04</span><h3>Launch with clarity</h3><p>Receive the finished work and a clear handover.</p></article></div><p class="deposit-note">For jobs over ${gbp(DEPOSIT_THRESHOLD)}, a ${DEPOSIT_PERCENT}% deposit is due after you accept the quote.</p></div></section>
<section class="quote-section" id="quote"><div class="wrap quote-layout"><div class="quote-intro"><p class="eyebrow">Start a conversation</p><h2>Tell us what you have in mind.</h2><p>Send a few details and we’ll get back to you with questions or a written quote. There’s no obligation to go ahead.</p><div class="quote-promise"><span aria-hidden="true">↗</span><p><strong>Clear next steps.</strong><br>We’ll confirm the scope, price and timing before any work starts.</p></div></div><div class="quote-form-panel"><h3>Get a quote</h3><p class="form-lede">A few details are enough to get started.</p>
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
</form></div></div></section>`, 'intake.js');

page('pricing.html', 'Pricing', 'Fixed starting prices in GBP for websites, Discord setup, automation and care.', `<section><div class="wrap"><h1>Pricing</h1><p>Prices shown are fixed for the listed standard scope. Any extra requirements are agreed in a written quote before work starts. For larger projects, the approved quote and invoice set the exact scope, total and any deposit; checkout charges only an invoice you have approved.</p>${cards(SERVICES)}<p class="small muted">Monthly site care renews at £20/month. There is no payment until you approve the scope and receive an invoice.</p><a class="button" href="index.html#quote">Request a written quote</a></div></section>`);
page('payment.html', 'Payment', 'How to pay.', `<section class="page-section"><div class="wrap narrow content-panel"><p class="eyebrow">Simple and secure</p><h1>Payment</h1><p class="lead">Payment instructions are provided with your invoice, once a quote is accepted.</p><ul class="payment-list">${PAYMENT_METHODS.filter((m) => m !== 'Stripe Payment Link' || cfg.stripeLink).map((m) => `<li>${m}</li>`).join('')}</ul><p>Jobs over ${gbp(DEPOSIT_THRESHOLD)}: ${DEPOSIT_PERCENT}% deposit to start, the rest on delivery. Smaller jobs are paid on delivery.</p><p>Payment details appear only on your invoice. Check with ${contact} before paying if any bank details seem to have changed.</p>${cfg.stripeLink ? `<p>Only use the Stripe link shown on your invoice, or <a class="button" href="${esc(cfg.stripeLink)}" rel="noopener">pay by Stripe</a> with your invoice number.</p>` : ''}</div></section>`);
page('portfolio.html', 'Sample work types', 'Examples of the kinds of work offered.', `<section><div class="wrap"><h1>Sample work types</h1><p>These describe the kinds of project on offer. They are examples, not past clients.</p><div class="grid">${[['One-page launch site', 'Offer, key details and a contact route.'], ['Small business website', 'Services, about and contact, readable on phones.'], ['Community Discord', 'Welcome area, support channels, roles and permissions.'], ['Form-to-sheet automation', 'Enquiries logged and flagged for follow-up.'], ['Website refresh', 'Clearer content and layout for an existing site.'], ['Monthly care', 'Checks, backups and small edits.']].map(([t, d]) => `<article class="card"><p class="tag">Sample type</p><h3>${t}</h3><p>${d}</p></article>`).join('')}</div></div></section>`);
page('status.html', 'Your project status', 'Private status page.', `<section><div class="wrap narrow"><h1>Your status</h1><div id="status" aria-live="polite">Loading…</div></div></section>`, 'status.js');
page('checkout.html', 'Secure checkout', 'Review your Fox Digital quote and pay an issued invoice securely with Stripe.', `<section class="page-section checkout-section"><div class="wrap narrow"><p class="eyebrow">Private customer checkout</p><h1>Review and pay securely.</h1><p class="lead">Any payment amount comes from an invoice issued after you and Fox Digital agree the quote. Card details are entered on Stripe’s secure checkout page.</p><div id="checkout" aria-live="polite"><p>Loading your quote and invoices…</p></div></div></section>`, 'checkout.js');
page('account.html', 'Customer account', 'Manage your Fox Digital enquiries, orders, invoices and subscriptions.', `<section class="page-section"><div class="wrap narrow"><p class="eyebrow">Your work, in one place</p><h1>Customer account</h1><p class="lead">Sign in to follow your orders, pay invoices and manage a site care subscription.</p><div id="account" aria-live="polite"><p>Loading account…</p></div></div></section>`, 'account.js');

page('privacy.html', 'Privacy', 'How your data is used.', `<section><div class="wrap narrow"><h1>Privacy</h1>
<h2>Who we are</h2>${trader}
<h2>What we collect</h2><p>The details you type into the enquiry form, order requests, account email and password hash, messages about your project, and invoice and payment records. A one-way hash of your IP address is kept to limit spam. We never store card numbers; Stripe handles card details.</p>
<h2>Why, and our lawful basis</h2><p>To quote and carry out work you ask for (contract, or steps before a contract), to keep financial records (legal obligation) and to protect the service (legitimate interests).</p>
<h2>Where it is held</h2><p>On Cloudflare services, which may process data outside the UK under their data protection terms. Resend delivers verification codes and owner payment alerts. Stripe processes card payments and monthly site care billing under its own policies. Enquiry details may be processed by an AI model on Cloudflare (Workers AI) to help draft quotes, replies and website text, which a person reviews. Your data is not sold.</p>
<h2>How long</h2><p>Enquiries that do not become work: up to 12 months. Financial records: as long as tax law requires.</p>
<h2>Cookies</h2><p>When you sign in, this site uses a strictly necessary Secure, HttpOnly session cookie to keep you signed in. It is not used for advertising or tracking.${cfg.cloudflareAnalyticsToken ? ' The site also uses Cloudflare Web Analytics, which is cookie-free.' : ''}</p>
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
<li><strong>Monthly site care.</strong> If included in your accepted quote, the first 30 days are included in the project price. After that, the agreed amount renews monthly through Stripe until you cancel in the secure billing portal. Cancelling before the next renewal stops the next charge. Your statutory rights are not affected.</li>
<li><strong>Problems.</strong> Tell us within 14 days of delivery and we will fix faults in our work. Your statutory rights are not affected.</li>
<li><strong>Law.</strong> The law of the part of the UK where the business is established applies. Consumers keep their local rights.</li>
<li><strong>Reviews.</strong> No fake, paid or invented reviews, ever.</li></ol></div></section>`);

console.log(`Site built to apps/site/dist (API: ${apiUrl || 'same origin'})`);
if (missing.length) console.warn(`WARNING: set ${missing.join(', ')} in site.config.json before publishing.`);
