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
