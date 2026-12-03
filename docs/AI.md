# AI writing and provider routing

Fox Digital uses a free-first AI router. It never selects a paid model as a fallback. The owner must keep each provider account on its free tier and must not add payment methods or credits where doing so changes the account to paid usage.

## Providers

| Provider | Default model / route | Availability |
|---|---|---|
| Groq | `openai/gpt-oss-120b` | Enabled when external providers are enabled and a key is configured |
| Gemini | `gemini-2.5-flash` | Enabled when external providers are enabled and a key is configured; free-tier availability varies by account and region |
| OpenRouter | `openrouter/free` | Enabled with a key; uses the free-model router only, with provider data collection denied |
| Cloudflare Workers AI | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Uses the existing AI binding and Cloudflare's daily free allocation |
| SambaNova Cloud | `gpt-oss-120b` | Evaluation/preview only; isolated from production |
| Cohere | `command-a-plus-05-2026` | Trial/evaluation only; never used for production customer work |
| NVIDIA NIM | `meta/llama-3.3-70b-instruct` | Developer trial only; never used for production customer work |

## Required Worker secrets

Create keys only for providers you have personally registered with, then add them in Cloudflare Dashboard → Workers & Pages → fox-digital → Settings → Variables and Secrets → Add secret. Keep the values as secrets (not plain-text variables). For evaluation-only providers, add the keys only to the preview environment if you want to test them; do not add or enable them for production customer workflows. The current production Worker has no keys for these four new external providers yet.\n\nAdd keys only for providers you have personally registered with:

- `OPENROUTER_API_KEY`
- `SAMBANOVA_API_KEY`
- `COHERE_API_KEY`
- `NVIDIA_NIM_API_KEY`

Existing secrets `GROQ_API_KEY` and `GEMINI_API_KEY` remain in use. Do not paste keys into GitHub, chat, source files or the dashboard.

Set `EXTERNAL_AI_ENABLED=1` to enable Groq, Gemini and OpenRouter. The preview environment has `AI_ENABLE_EVALUATION_PROVIDERS=1`; evaluation providers additionally require their own secrets. Production explicitly sets `AI_ENVIRONMENT=production`, so Cohere, SambaNova and NVIDIA are not eligible for production routing even if their keys are present.

## Free-tier and licence cautions

- OpenRouter's `openrouter/free` route is restricted to free models. Its free-model usage has published request limits; free model availability can change. Provider data collection is set to `deny`, so a model endpoint that cannot meet that requirement should not be selected.
- SambaNova free-tier availability and model eligibility can change. Treat preview/evaluation models as non-production until the provider confirms commercial production rights for the exact model and account.
- Cohere trial keys are free for testing and prototypes, but production keys are separately metered. The router therefore blocks Cohere in production.
- NVIDIA API Catalog trial access is limited to testing/evaluation and is not licensed for production or real end-user workloads. The router therefore blocks NVIDIA in production.
- Cloudflare Workers AI includes 10,000 Neurons/day on Workers Free. On Workers Paid, usage above the daily allocation is chargeable. Keep the Cloudflare account on the Free plan to maintain a £0 setup.
- External API providers control their own account billing and free-tier eligibility. The code pins free model routes where possible, but it cannot inspect your provider billing settings or guarantee that a provider will never change its terms. Do not add payment methods, credits, auto-top-ups or paid subscriptions if £0 is a hard requirement.

## Fallback and safety

1. Groq, Gemini and OpenRouter are tried in order when enabled and configured.
2. Cloudflare Workers AI is the next fallback.
3. SambaNova, Cohere and NVIDIA are only eligible in the preview/development environment when the explicit evaluation flag is enabled.
4. A timeout, rate limit, provider error, empty response or invalid JSON moves to the next eligible provider.
5. If every provider fails or the shared daily AI call cap is reached, Fox Digital uses its existing templates/placeholders. No paid provider is silently substituted.
6. AI drafts never set prices, deposits, invoices, approvals or payment states. The existing text safety filter still applies, and a human must review drafts before approval.

## Dashboard checks

Use **Settings → AI → Test AI** to check the current eligible route. The provider status response lists each provider as configured/enabled and marks evaluation-only providers. A configured key is not proof that the key has quota: a live test is needed.

## Existing business workflow

| AI writes | Plain code decides |
|---|---|
| Website tagline and section text | Prices, deposits and invoices |
| Opening of each proposal | Lead scores |
| Enquiry reply drafts | Approvals and every action |
| Post and ad wording | QA checks |

- AI runs only from owner actions and the scheduled cycle, never directly from the public enquiry form.
- The daily AI cap is controlled by `AI_DAILY_LIMIT`.
- Rejected or failed text falls back to templates or highlighted placeholders.
- Customer enquiry text is sent to whichever eligible AI provider answers. Check the provider's privacy terms before enabling it for real customer information.
