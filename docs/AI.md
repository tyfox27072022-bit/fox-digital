# AI writing (free)

| AI writes (when deployed) | Plain code decides |
|---|---|
| Website tagline and section text | Prices, deposits, invoices |
| Opening of each proposal | Lead scores |
| Enquiry reply drafts | Approvals and every action |
| Post and ad wording | QA checks |

- Uses the `[ai]` binding in wrangler.toml only when `AI_BILLING_MODE=free` is explicitly set after confirming the account is on a free-only configuration. Without that exact setting, AI calls are disabled and templates are used. Never set it if usage could be billed.
- `AI_DAILY_LIMIT` (default 40 calls) caps use. The billing-mode guard is fail-closed; enabling AI writing in dashboard settings alone cannot activate a metered binding. `AI_MODEL` overrides the model. Cloudflare retires models from time to time: if "Test AI" fails, check the model catalogue.
- A filter rejects replies containing links, contact details, prices, review wording, or numbers and claims not in the enquiry. It cannot catch every invented statement. Read everything before approving.
- Rejected or failed text falls back to templates or highlighted placeholders.
- AI runs only from your actions and the cycle, never directly from the public form.
- Proposals are personalised up to 2 per cycle, replies 2, website builds 2.
- Rebuilding a project replaces your edits with new text.
- Turn off in AI / settings (needs approval). Enquiry text is sent to the model, which the privacy page states.
- Discord plans, automation code and maintenance lists remain templates.
