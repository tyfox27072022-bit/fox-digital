// SINGLE SOURCE OF TRUTH for fixed prices. The API, quotes, invoices and public site all read this file.
// All money is in pence. After editing: run `npm run build`, test, then deploy the matching Worker build.
export const SERVICES = [
  { code: 'landing', name: 'Landing Page', min: 7500, max: 7500, type: 'website', blurb: 'One focused page to explain your offer and collect enquiries.' },
  { code: 'starter_site', name: 'Starter Website', min: 15000, max: 15000, type: 'website', blurb: 'A small, tidy site for a new business.' },
  { code: 'business_site', name: 'Business Website', min: 25000, max: 25000, type: 'website', blurb: 'More sections and pages for an established business.' },
  { code: 'refresh', name: 'Website Refresh', min: 17500, max: 17500, type: 'website', blurb: 'A new look and clearer content for an existing site.' },
  { code: 'discord', name: 'Discord Server Setup', min: 7500, max: 7500, type: 'discord', blurb: 'Channels, roles and permissions planned and set up.' },
  { code: 'discord_flows', name: 'Discord Automation', min: 10000, max: 10000, type: 'discord', blurb: 'Server setup plus onboarding and support workflows.' },
  { code: 'automation', name: 'Business Automation', min: 10000, max: 10000, type: 'automation', blurb: 'Remove one repetitive task using free tools.' },
  { code: 'care', name: 'Website Care', min: 2000, max: 2000, type: 'maintenance', monthly: true, blurb: 'Monthly checks, small edits and backups.' },
  { code: 'seo', name: 'SEO Setup', min: 4000, max: 4000, type: 'addon', blurb: 'Titles, descriptions and a search checklist.' },
  { code: 'rush', name: 'Rush Delivery', min: 3000, max: 3000, type: 'addon', blurb: 'Priority scheduling, subject to availability.' },
];

export const DEPOSIT_THRESHOLD = 15000; // jobs OVER £150 need a deposit
export const DEPOSIT_PERCENT = 50;
export const PAYMENT_METHODS = ['UK bank transfer (preferred)', 'Stripe Payment Link', 'PayPal on request'];

export const service = (code) => SERVICES.find((s) => s.code === code);
export const gbp = (pence) => '£' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: pence % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const priceRange = (s) => `${gbp(s.min)}${s.monthly ? '/month' : ''}`;
export const depositFor = (total) => (total > DEPOSIT_THRESHOLD ? Math.round((total * DEPOSIT_PERCENT) / 100) : 0);
