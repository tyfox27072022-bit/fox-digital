# Fox Digital runbook

Written 8 December 2026. Procedures marked **untested** have not been rehearsed.

## Customer journey
1. Visitor sends the enquiry form (gets a private status link) or pays through the checkout.
2. Lead, draft quote and acknowledgement are prepared. The owner approves before anything is sent, and sends it from their own email.
3. Owner records acceptance. A project and any deposit invoice are created.
4. Build, edit, run QA. Website customers preview, request changes and approve on their status page.
5. Handover (owner approval), final invoice, optional hosting.
6. Support by email.

## Fulfilment checklists
Every job: scope matches the paid item; deposit recorded; QA run; handover file completed; final invoice.

- **Websites** (landing, starter, business, refresh): replace every placeholder; check each page on a phone; confirm rights to text and images; customer approval; publish. Refresh: save a copy of the old site first.
- **Discord**: client stays server owner; confirm authorisation before live setup; test with a non-staff account; remove or restrict the bot.
- **Automation, chatbot, CRM**: agree trigger, inputs, outputs and acceptance test in writing; build with dummy data in the client's own accounts; test invalid and duplicate input; document running costs.
- **Care**: monthly checklist; keep a copy of the files; send the note only after approval.
- **SEO, social, branding, Google Business, email marketing, templates, online store**: no builder exists. Deliver by hand against the service description; the client owns the accounts.

## Messages to adapt (send by hand)
- **Order received**: "Thanks, {name}. I have your order for {service}. I will confirm scope and a delivery date by {date}."
- **Progress**: "Update on {business}: done {x}; next {y}; I need {z} from you."
- **Ready for approval**: "Your preview is ready: {private link}. Please approve it or tell me what to change."
- **Handover**: "{business} is delivered: {url}. Handover notes attached. Tell me about any fault within 14 days."
These are service messages. Send marketing only to people who opted in, and stop when asked.

If an email bounces: check the address, try one other route the customer gave you, and add a note to the lead.

## Complaints, cancellation, refunds
1. Add a note to the lead the day it arrives and acknowledge within 2 working days (suggested target).
2. Compare with the quote and the terms page.
3. Fox Digital never initiates or records refunds. Escalate refund requests and complaints to the owner for handling outside the platform; no refund action is available to the agent.
4. Hosting cancellation is done by the customer in the Stripe billing portal.
5. When hosting ends the site stops being served; files stay in the database. Offer the ZIP download.

## AI agents
Agents run fixed steps on a schedule. They can research leads, prepare quotes and customer replies, create builds, run QA, draft marketing content and issue invoices once legal identity and payment details are configured. Issuing an invoice records an amount owed; it does not collect or transfer money and does not send an email. External messages and social posts are not sent or published by the current integrations. Customer acceptance and handover still require the relevant customer/owner sign-off. Refunds and spending are permanently blocked. Emergency stop pauses agent operations. AI wording is filtered and customer text is treated as data. Check Activity logs for failures.

## Release (order matters)
Cloudflare Workers Builds deploys `main` automatically and **does not run database migrations**.
1. Approve the release.
2. Note the current Worker version ID (the rollback point) and a D1 Time Travel bookmark: `npx wrangler d1 time-travel info fox-digital`.
3. Review the branch's migration list before applying anything. This draft adds only `0019_ai_daily_quota.sql`; production D1 was last confirmed through `0018_tracking_and_support.sql`. Do not apply the migration until the owner explicitly approves release and a fresh Time Travel bookmark is recorded.
4. Merge to `main`.
5. Check `/api/health`, sign in, send a test enquiry, check the logs.

## Rollback and restore (untested)
- Code: `npx wrangler rollback <version-id>`.
- Data: `npx wrangler d1 time-travel restore fox-digital --bookmark=<id>`. This overwrites everything after that point, including real orders. Check Stripe for payments made since.
- Rehearse on `fox-digital-preview` before relying on it, and check how long Time Travel keeps history on your plan.
- Migrations 0003 to 0007 are present in this branch; verify the production migration history before any release.

## Incident or data breach
1. Turn on emergency stop. 2. Rotate the affected secret (never `AUTH_PEPPER` without a plan: it breaks sign-in). 3. Write down what happened, when, and whose data. 4. A reportable personal data breach must go to the ICO within 72 hours. 5. Tell affected people if the risk to them is high.

## Retention, deletion, export
Unconverted enquiries: delete within 12 months (dashboard > lead > delete). This is manual. Keep financial records as long as tax law requires. For an access request, copy the lead, quotes, messages and invoices.
