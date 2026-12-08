# FoxDigitalAI — Autonomous Business Operating System

## Purpose

FoxDigitalAI is the AI management and workforce system that operates Fox Digital. It is not a standalone chatbot collection. The owner gives the CEO/Orchestrator a business goal; the orchestrator plans the work, assigns specialist agents, coordinates tools, checks outcomes and reports progress.

## Non-negotiable financial safety policy

**No spending without explicit owner approval.** This applies to every agent, tool, integration, API provider and automation.

- Default operating budget: £0.
- Paid model/API requests are disabled unless the owner has explicitly configured and approved that provider, model, and spending limit.
- No purchases, subscriptions, upgrades, paid hosting, advertising spend, contractor hiring, transfers, refunds or other money movement without a specific approval.
- An approval must show the supplier, purpose, exact amount and currency, one-off or recurring status, renewal/cancellation terms, and any free alternative.
- Approval is single-action and time-limited. It cannot be reused for a different amount, supplier or purpose.
- Silence, timeout, missing approval, ambiguous approval, or unavailable approval service means DENY.
- Agents cannot approve their own requests. The CEO/Orchestrator cannot override the policy.
- All requests, decisions and execution results are recorded in an audit log.
- A global emergency stop blocks autonomous actions.

## Operating model

1. Owner supplies a goal or standing business objective.
2. CEO/Orchestrator converts it into a plan with measurable outcomes and bounded tasks.
3. Specialist agents claim tasks and work through least-privilege tools.
4. Agents share business memory, task status, evidence and handoffs.
5. A reviewer/QA agent checks important outputs before they are presented or published.
6. The system executes only actions covered by its permission policy; external, irreversible, sensitive and financial actions require the appropriate owner approval.
7. The orchestrator monitors results, reports progress and creates the next work cycle.

## Specialist workforce

- CEO / Business Orchestrator — priorities, planning, delegation, coordination and reporting.
- Market Research — competitors, customer needs, opportunities and evidence.
- Marketing — campaign plans, copy, creative briefs and publishing queues.
- Sales — inbound lead qualification, proposal drafts and pipeline follow-up.
- Customer Service — enquiry triage and response drafts.
- Delivery / Project Manager — scopes, milestones, task assignments and handovers.
- Website & Software Development — code changes, tests and preview builds.
- QA / Compliance — quality checks, factual checks and policy enforcement.
- Finance — cash-flow and performance reporting, draft invoices and expense review; no autonomous payment authority.
- Security — access reviews, dependency checks, incident triage and audit review.

## Autonomy tiers

- Tier 0 — read and analyse: allowed within configured data access.
- Tier 1 — create internal drafts, plans, reports and task records: allowed.
- Tier 2 — reversible internal changes: only with explicit per-tool permission and audit logging.
- Tier 3 — publish, contact customers, deploy production changes or change business settings: owner approval required unless a narrowly scoped standing permission is explicitly configured.
- Tier 4 — spend money, create paid commitments, move funds, hire, issue refunds or upgrade services: always require explicit approval for the exact action. No standing blanket approval.

## Provider and API-key management

- Support provider adapters (for example OpenAI-compatible APIs, Anthropic, Gemini, Groq, OpenRouter and local Ollama) without hard-coding one provider.
- API keys are optional. No key is generated or assumed to exist.
- Never place keys in source control, browser code, logs, D1 plaintext or agent prompts.
- Store secrets only in an approved secret store; show masked values and allow rotation/revocation.
- Provider tests and model calls can incur charges; they must remain disabled until the owner approves the provider and usage budget.
- Display provider, model, request count, estimated cost and budget status per agent.
- Stop model calls at the approved budget or provider free-tier limit; never silently switch to a paid model.

## Implementation status and safeguards

This document is the target operating contract, not a claim that all capabilities are already implemented or deployed.

Existing branch code contains rule-based business workflow steps and approval-gated drafts. Before enabling autonomous operation, verify each tool's permissions, add comprehensive spend interception, secure provider secrets, implement durable orchestration/task state, add agent-level budgets, and test denial paths. Production deployments and production database migrations remain separately approval-gated.

## Current implementation boundary

The CEO now attempts a constrained AI-generated plan using only existing safe workflow step codes when the explicitly enabled free-only AI binding is available. If AI is unavailable, over its limit or returns an unsafe/invalid plan, it falls back to a deterministic nine-step plan. This is a guarded planning foundation, not yet a fully autonomous AI CEO. It does not browse the public web, cold-contact prospects, publish posts, deploy production code, or transact. Those capabilities require separately permissioned integrations and tests.

The provider vault stores keys encrypted but leaves them disabled. No saved provider key is used for inference. The existing Cloudflare AI writing integration remains separate and is subject to its configured daily limit and Cloudflare account plan.

- Cloudflare AI inference also fails closed unless `AI_BILLING_MODE=free` is explicitly configured after verifying no-charge free-tier use. Dashboard AI toggles alone cannot authorize a potentially billable call.

- Goal plans are generated through the guarded AI writing interface when explicitly configured for free-only usage; all proposed steps are allow-listed and titles are filtered. Unsafe or unavailable plans fall back to the deterministic safe plan.
- Orchestrator task claiming uses a conditional update so concurrent invocations cannot both claim the same queued task.
- Owners can pause and resume active goals from the workforce dashboard.
