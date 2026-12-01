<<<<<<< HEAD
// SINGLE SOURCE OF TRUTH for prices. The API, quotes, invoices and public site all read this file.
// All money is in pence. After editing: run `npm run build`, then redeploy.
export const SERVICES = [
  { code: 'landing', name: 'Landing page', min: 6900, max: 9900, type: 'website', blurb: 'One focused page to explain your offer and collect enquiries.' },
  { code: 'starter_site', name: 'Starter website', min: 11900, max: 17900, type: 'website', blurb: 'A small, tidy site for a new business.' },
  { code: 'business_site', name: 'Business website', min: 19900, max: 29900, type: 'website', blurb: 'More sections and pages for an established business.' },
  { code: 'refresh', name: 'Website refresh', min: 14900, max: 24900, type: 'website', blurb: 'A new look and clearer content for an existing site.' },
  { code: 'discord', name: 'Discord setup', min: 4900, max: 8900, type: 'discord', blurb: 'Channels, roles and permissions planned and set up.' },
  { code: 'discord_flows', name: 'Discord + workflows', min: 8900, max: 13900, type: 'discord', blurb: 'Server setup plus onboarding and support workflows.' },
  { code: 'automation', name: 'Simple automation', min: 6900, max: 12900, type: 'automation', blurb: 'Remove one repetitive task using free tools.' },
  { code: 'care', name: 'Site care', min: 1500, max: 2500, type: 'maintenance', monthly: true, blurb: 'Monthly checks, small edits and backups.' },
  { code: 'seo', name: 'SEO starter', min: 2900, max: 4900, type: 'addon', blurb: 'Titles, descriptions and a search checklist.' },
  { code: 'rush', name: 'Faster turnaround', min: 2500, max: 5000, type: 'addon', blurb: 'Priority scheduling, subject to availability.' },
];

export const DEPOSIT_THRESHOLD = 15000; // jobs OVER £150 need a deposit
export const DEPOSIT_PERCENT = 50;
export const PAYMENT_METHODS = ['UK bank transfer (preferred)', 'Stripe Payment Link', 'PayPal on request'];

export const service = (code) => SERVICES.find((s) => s.code === code);
export const gbp = (pence) => '£' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: pence % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const priceRange = (s) => `${gbp(s.min)}–${gbp(s.max)}${s.monthly ? '/mo' : ''}`;
export const depositFor = (total) => (total > DEPOSIT_THRESHOLD ? Math.round((total * DEPOSIT_PERCENT) / 100) : 0);
=======
/** Fox Digital ultra-budget GBP pricing — single source of truth */
export const PRICES = [
  { id: 'web-landing', name: 'Landing Page', category: 'website', priceFrom: 69, priceTo: 99, unit: 'one_time', description: 'One clean page. Mobile-ready.' },
  { id: 'web-starter', name: 'Starter Website', category: 'website', priceFrom: 119, priceTo: 179, unit: 'one_time', description: '1–3 pages for local / solo businesses.' },
  { id: 'web-business', name: 'Business Website', category: 'website', priceFrom: 199, priceTo: 299, unit: 'one_time', description: 'Up to 5–6 pages.' },
  { id: 'web-redesign', name: 'Website Refresh', category: 'website', priceFrom: 149, priceTo: 249, unit: 'one_time', description: 'Update an old site for mobile.' },
  { id: 'discord-setup', name: 'Discord Server Setup', category: 'discord', priceFrom: 49, priceTo: 89, unit: 'one_time', description: 'Channels, roles, tickets layout.' },
  { id: 'discord-advanced', name: 'Discord + Workflow Pack', category: 'discord', priceFrom: 89, priceTo: 139, unit: 'one_time', description: 'Setup + free bot recommendations.' },
  { id: 'auto-basic', name: 'Simple Automation', category: 'automation', priceFrom: 69, priceTo: 129, unit: 'one_time', description: '1–2 simple automations.' },
  { id: 'maintain-basic', name: 'Site Care', category: 'maintenance', priceFrom: 15, priceTo: 25, unit: 'monthly', description: 'Light monthly care.' },
  { id: 'seo-pack', name: 'SEO Starter Pack', category: 'addon', priceFrom: 29, priceTo: 49, unit: 'one_time', description: 'Titles, meta, sitemap basics.' },
  { id: 'rush', name: 'Faster Turnaround', category: 'addon', priceFrom: 25, priceTo: 50, unit: 'one_time', description: 'Priority slot when available.' }
];

export function formatPrice(p) {
  if (p.priceTo && p.priceTo !== p.priceFrom) return `£${p.priceFrom}–£${p.priceTo}${p.unit === 'monthly' ? '/mo' : ''}`;
  return `£${p.priceFrom}${p.unit === 'monthly' ? '/mo' : ''}`;
}
>>>>>>> 6a1b627eb60ac703542396777be639213fa21831
