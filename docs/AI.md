# AI writing (free)

| AI writes (when deployed) | Plain code decides |
|---|---|
| Website tagline and section text | Prices, deposits, invoices |
| Opening of each proposal | Lead scores |
| Enquiry reply drafts | Approvals and every action |
| Post and ad wording | QA checks |

- Uses the `[ai]` binding in wrangler.toml. No key. The Workers Free plan includes a daily allowance, and requests fail (not bill) once it is used. On a **paid** Workers plan, extra use is charged, so stay on Free for £0.
- `AI_DAILY_LIMIT` (default 40 calls) caps use. `AI_MODEL` overrides the model. Cloudflare retires models from time to time: if "Test AI" fails, check the model catalogue.
- A filter rejects replies containing links, contact details, prices, review wording, or numbers and claims not in the enquiry. It cannot catch every invented statement. Read everything before approving.
- Rejected or failed text falls back to templates or highlighted placeholders.
- AI runs only from your actions and the cycle, never directly from the public form.
- Proposals are personalised up to 2 per cycle, replies 2, website builds 2.
- Rebuilding a project replaces your edits with new text.
- Turn off in AI / settings (needs approval). Enquiry text is sent to the model, which the privacy page states.
- Discord plans, automation code and maintenance lists remain templates.
