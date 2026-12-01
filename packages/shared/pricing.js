// SINGLE SOURCE OF TRUTH for prices. The API, quotes, invoices and public site all read this file.
// All money is in pence. Prices are fixed GBP amounts agreed for the public catalogue.
export const SERVICES = [
  { code: 'landing', name: 'Landing page', min: 7900, max: 7900, type: 'website', blurb: 'One focused page to explain your offer and collect enquiries.' },
  { code: 'starter_site', name: 'Starter website', min: 14900, max: 14900, type: 'website', blurb: 'A small, tidy site for a new business.' },
  { code: 'business_site', name: 'Business website', min: 24900, max: 24900, type: 'website', blurb: 'More sections and pages for an established business.' },
  { code: 'refresh', name: 'Website refresh', min: 18900, max: 18900, type: 'website', blurb: 'A new look and clearer content for an existing site.' },
  { code: 'discord', name: 'Discord setup', min: 6900, max: 6900, type: 'discord', blurb: 'Channels, roles and permissions planned and set up.' },
  { code: 'discord_flows', name: 'Discord + workflows', min: 11900, max: 11900, type: 'discord', blurb: 'Server setup plus onboarding and support workflows.' },
  { code: 'automation', name: 'Simple automation', min: 8900, max: 8900, type: 'automation', blurb: 'Remove one repetitive task using free tools.' },
  { code: 'care', name: 'Website Care', min: 2000, max: 2000, type: 'maintenance', monthly: true, blurb: 'Monthly checks, small edits and backups.' },
  { code: 'seo', name: 'SEO starter', min: 3900, max: 3900, type: 'addon', blurb: 'Titles, descriptions and a search checklist.' },
  { code: 'rush', name: 'Faster turnaround', min: 2500, max: 2500, type: 'addon', blurb: 'Priority scheduling, subject to availability.' },
];

export const DEPOSIT_THRESHOLD = 15000; // jobs OVER £150 need a deposit
export const DEPOSIT_PERCENT = 50;
export const PAYMENT_METHODS = ['Card payment through Stripe Checkout', 'Apple Pay or Google Pay where supported by the customer device and browser'];

export const service = (code) => SERVICES.find((s) => s.code === code);
export const gbp = (pence) => '£' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: pence % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const priceRange = (s) => `${gbp(s.min)}${s.max !== s.min ? '–' + gbp(s.max) : ''}${s.monthly ? '/month' : ''}`;
export const depositFor = (total) => (total > DEPOSIT_THRESHOLD ? Math.round((total * DEPOSIT_PERCENT) / 100) : 0);
