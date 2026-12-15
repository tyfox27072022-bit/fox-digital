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

Cloudflare Workers Builds deploys `main` automatically. A successful code deployment does **not** apply D1 migrations.

1. Before preparing a release, inspect the current production Worker version and confirm the rollback target. Record a fresh D1 Time Travel bookmark with `npx wrangler d1 time-travel info fox-digital`.
2. Compare the migration files in the proposed change with the live production migration history. Use `npx wrangler d1 migrations list fox-digital --remote` and inspect the exact SQL for every pending migration. Do not rely on migration numbers or statements copied from an older runbook; production may have advanced.
3. Confirm the preview database is separate and that preview configuration does not point at production. Test migrations and application behavior against preview first wherever possible.
4. Do not apply production migrations, change production secrets/bindings, or run destructive data operations without explicit owner approval. A backup bookmark is a recovery aid, not proof that restore has been tested.
5. Merge only after the required CI checks pass. Then verify the Pages deployment, Worker version/traffic, `/api/health`, sign-in, a safe test enquiry, and relevant logs.
6. If a check fails, stop further rollout and investigate. Do not assume a successful unit/build job means the browser journey or production integration passed.

Never infer the live migration position from this document. The current production migration state must be checked directly before each release.


### Preview database compatibility gate

The current `fox-digital-preview` D1 database is **not migration-compatible with production** and must not be treated as a clean preview target. Its recorded migration history contains preview-specific files named `0018_ai_daily_quota.sql`, `0019_invoice_accounting_refunded.sql`, and `0020_accounting_refund_claims.sql`. Production uses those same migration numbers for different changes, including tracking/support, AI quota, and the agent work queue. The preview database also lacks production tables and migrations through `0024_operational_alerts.sql`.



A read-only inventory on 15 December 2026 found that the preview database is **not empty**: `agents` contains 10 enabled agent definitions and `settings` contains 13 keys. The other 26 application tables inspected had zero rows; the migration ledger contains 10 entries. The settings key list includes business identity/contact fields and bank-account fields. Their values were deliberately not read or copied. Therefore, do not drop, recreate, or overwrite the preview database on the assumption that it contains no configuration. Any recovery plan must preserve or securely re-enter the required settings and agent configuration, and must explicitly account for sensitive values without exposing them in logs or reports.

Until preview recovery is completed, do not apply the production migration chain to this existing preview database and do not claim that it validates production migrations. Before using preview for release validation, take and verify an independent backup, inventory its schema and data, choose an isolated replacement or an explicitly approved rebuild, and verify the resulting migration history and application bindings. Keep production and preview database IDs distinct. If a safe preview cannot be established, stop the release rather than skipping the migration gate.

## Incident or data breach
1. Turn on emergency stop. 2. Rotate the affected secret (never `AUTH_PEPPER` without a plan: it breaks sign-in). 3. Write down what happened, when, and whose data. 4. A reportable personal data breach must go to the ICO within 72 hours. 5. Tell affected people if the risk to them is high.

## Retention, deletion, export
Unconverted enquiries: delete within 12 months (dashboard > lead > delete). This is manual. Keep financial records as long as tax law requires. For an access request, copy the lead, quotes, messages and invoices.
