# AI writing and provider policy

## Current production state

AI inference is **disabled in production**. The deployed configuration keeps:

- `AI_DAILY_LIMIT=0`
- `ALLOW_CLOUDFLARE_AI=0`
- `ALLOW_PAID_AI=0`
- `EXTERNAL_AI_ENABLED=0`

The application therefore uses deterministic rules and templates for its routine workflows. A configured AI binding or stored provider key does not mean that provider is enabled or approved for use.

An unset, empty or invalid `AI_DAILY_LIMIT` fails closed to zero. The dashboard also reports providers as disabled when this limit is zero.

### Cloudflare Workers AI free allocation (checked 10 December 2026)

Cloudflare currently lists a free allocation of 10,000 Neurons per day on both Workers Free and Workers Paid. On Workers Free, requests fail after the daily allocation; on Workers Paid, usage above the allocation is billed at $0.011 per 1,000 Neurons. Some frontier models require a paid billing method. See the [official Workers AI pricing page](https://developers.cloudflare.com/workers-ai/platform/pricing/).

The connected Cloudflare account could not be checked for its Workers plan or spend policies because this connection lacks Billing Read permission. Therefore the free-plan no-overage behaviour is not verified for this account. Keep inference disabled until the plan and billing controls are confirmed. The default model is now the lower-neuron Llama 3.1 8B option. Cloudflare lists 34,868 output Neurons per million tokens for this model versus 204,805 for the 70B option (about 5.9 times higher). Larger models must be selected explicitly through `AI_MODEL` after a cost review. The application's request-count quota is not itself a Neuron spending cap.

## Before enabling any provider

Do not enable Cloudflare Workers AI, Groq, Gemini, or another provider until the owner has explicitly approved the change after reviewing:

1. Whether the account or model can incur charges, including overages.
2. The actual hard spending/quota controls and what happens when a limit is reached.
3. Data retention, training use, subprocessors, and data-processing terms.
4. Which customer fields or enquiry contents would be sent to the provider.
5. A tested fallback path that keeps the service working without model access.

A request-count limit is not automatically a financial spending cap. Never raise the production daily limit or add/activate a paid provider without explicit approval.

## Free-tier comparison (reviewed 15 December 2026)

- **Workers AI** is the best fit for the existing Worker because it uses the already configured binding and avoids exporting enquiry text to another AI provider. Cloudflare currently lists 10,000 Neurons per day; requests stop on Workers Free after the allocation, while Workers Paid charges $0.011 per 1,000 Neurons above it. The connected account's plan is not verified, so this is not a guaranteed no-charge configuration for Fox Digital.
- **Gemini API** offers free access to selected models with rate limits. Google's pricing page says free-tier content may be used to improve its products; it is unsuitable for customer enquiry data without a separate privacy and terms review. Account eligibility and quotas are not guaranteed.
- **Groq** exposes free-tier rate limits that vary by model and organization. Its higher Developer tier is usage billed. This is not a reliable no-cost production capacity commitment.
- The existing provider router can fall back between configured providers, but each attempt consumes its own quota reservation. Fallback is a resilience feature, not a guarantee of zero spend. No new model, key, provider or paid API was enabled for this release.

Sources: [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [Gemini API pricing and free-tier terms](https://ai.google.dev/gemini-api/docs/pricing), [Groq rate limits](https://console.groq.com/docs/rate-limits), [Groq billing FAQ](https://console.groq.com/docs/billing-faqs).

## Human review

AI-generated wording, if separately enabled and approved in a future release, must remain a draft for owner review. Prices, deposits, invoices, approvals, QA decisions, and external actions are controlled by application code and explicit approval gates.

See [autonomous operations](AUTONOMOUS_OPERATIONS.md) for the full operating boundary.
