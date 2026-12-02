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
  { code: 'social_media_pack', name: 'Social Media Starter Pack', min: 5000, max: 5000, type: 'marketing', blurb: '10 branded social media posts, profile optimisation, captions, hashtags and a content calendar.' },
  { code: 'branding_pack', name: 'Business Branding Pack', min: 6000, max: 6000, type: 'branding', blurb: 'Logo design, brand colours, font selection and basic brand guidelines.' },
  { code: 'google_business', name: 'Google Business Setup', min: 4500, max: 4500, type: 'marketing', blurb: 'Google Business Profile setup, business information, opening hours, categories and profile optimisation.' },
  { code: 'ai_chatbot', name: 'AI Customer Support Chatbot', min: 12500, max: 12500, type: 'automation', blurb: 'Website chatbot setup with FAQs, business information and customer enquiry collection. Third-party AI usage costs are separate.' },
  { code: 'online_store', name: 'Online Store Setup', min: 20000, max: 20000, type: 'website', blurb: 'Online shop setup with up to 10 products, payment integration and basic shop design. Platform and payment fees are separate.' },
  { code: 'email_marketing', name: 'Email Marketing Setup', min: 6500, max: 6500, type: 'marketing', blurb: 'Business email campaign setup, branded email template, welcome email and mailing list setup.' },
  { code: 'business_templates', name: 'Business Template Pack', min: 1500, max: 1500, type: 'digital', blurb: 'Invoice, quotation, business expense tracker and customer record templates.' },
  { code: 'mini_crm', name: 'Mini CRM Setup', min: 10000, max: 10000, type: 'automation', blurb: 'Customer database, lead tracking, sales pipeline and follow-up reminders.' },
];

// Monthly website hosting. All amounts are GBP pence; Stripe Checkout creates the recurring price at purchase time.
export const HOSTING_PLANS = [
  { code: 'starter', name: 'Starter Hosting', monthly: 999, maxFiles: 20, maxBytes: 1500000, description: 'One static website, SSL and a Fox Digital hosted address, with up to 20 files and 1.5 MB of content.' },
  { code: 'business', name: 'Business Hosting', monthly: 1999, maxFiles: 40, maxBytes: 4000000, description: 'One business website, SSL, custom-domain support and up to 4 MB of website files.' },
  { code: 'premium', name: 'Premium Hosting', monthly: 2999, maxFiles: 40, maxBytes: 8000000, description: 'One larger business website, SSL, custom-domain support and up to 8 MB of website files.' },
];

export const DEPOSIT_THRESHOLD = 15000; // jobs OVER £150 need a deposit
export const DEPOSIT_PERCENT = 50;
export const PAYMENT_METHODS = ['UK bank transfer (preferred)', 'Stripe Payment Link', 'PayPal on request'];

export const service = (code) => SERVICES.find((s) => s.code === code);
export const gbp = (pence) => '£' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: pence % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const priceRange = (s) => `${gbp(s.min)}${s.monthly ? '/month' : ''}`;
export const depositFor = (total) => (total > DEPOSIT_THRESHOLD ? Math.round((total * DEPOSIT_PERCENT) / 100) : 0);
