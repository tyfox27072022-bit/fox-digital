// Delivery packs for services that have no generator: the paid scope, the brief and the steps to deliver it.
import { service } from '../../../packages/shared/pricing.js';

const STEPS = {
  seo: ['Agree the pages and the area served', 'Write a unique title and description for each page', 'Check headings, image alt text and links', 'Submit the sitemap in the client\'s Search Console', 'Explain that rankings are not guaranteed'],
  social_media_pack: ['Confirm platforms and tone', 'Draft 10 posts with captions and hashtags', 'Write profile text', 'Make a content calendar', 'Client approves every post before it is published'],
  branding_pack: ['Confirm name, audience and styles liked', 'Check the name and logo ideas against existing trade marks', 'Draft logo options', 'Record colours with contrast checked, and fonts with their licences', 'Export logo files and a one-page guide'],
  google_business: ['Client creates or claims the profile in their own Google account', 'Enter accurate details, hours and categories', 'Add photos the client owns', 'Client completes Google verification', 'No review requests that offer rewards'],
  email_marketing: ['Client chooses and owns the email tool', 'Build the branded template and welcome email', 'Set up opt-in with proof of consent', 'Test unsubscribe', 'Send test messages only until the client approves'],
  business_templates: ['Prepare invoice, quote, expense and customer record templates', 'Add the client\'s name and branding', 'Check the totals formulas with sample figures', 'Hand over editable copies'],
  online_store: ['Client owns the store and payment accounts', 'Add up to 10 products', 'Set delivery, returns and tax settings the client supplies', 'Place a test order in test mode', 'Publish the terms, privacy and returns pages'],
  ai_chatbot: ['Agree the questions it may answer and when it hands over to a person', 'Client chooses the provider and accepts its costs and data terms', 'Load only approved information', 'Test wrong, hostile and off-topic questions', 'Tell visitors they are talking to a bot'],
  mini_crm: ['Agree fields, pipeline stages and reminders', 'Build in the client\'s own account', 'Test with dummy records', 'Set who can see the data', 'Show the client how to export and delete records'],
  rush: ['Agree the new delivery date in writing'],
};

export function deliveryPacks(lead) {
  const requirements = lead.intake?.requirements || {};
  return Object.entries(requirements).filter(([code]) => STEPS[code]).map(([code, answers]) => {
    const s = service(code);
    const brief = Object.entries(answers || {}).map(([k, v]) => `- ${k}: ${String(v).replace(/[\r\n]+/g, ' ')}`);
    return { path: `delivery-${code.replace(/_/g, '-')}.md`, content: [`# ${s.name}: ${lead.business_name}`, '', `Paid scope: ${s.blurb}`, '', '## Client answers', ...(brief.length ? brief : ['- none given']), '', '## Steps', ...STEPS[code].map((x) => `- [ ] ${x}`), '', '## Handover', '- [ ] Client has access in their own accounts', '- [ ] Work approved by the client', ''].join('\n') };
  });
}

// True when nothing ordered is an actual automation, so no script scaffold belongs in the project.
export const packsOnly = (lead) => {
  const codes = Object.keys(lead.intake?.requirements || {});
  return codes.length > 0 && codes.every((c) => STEPS[c] && !['ai_chatbot', 'mini_crm'].includes(c));
};
