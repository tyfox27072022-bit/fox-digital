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
