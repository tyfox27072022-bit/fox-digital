# Grok review and Cloudflare deployment brief — Fox Digital v3

You are reviewing and preparing the attached Fox Digital v3 project for deployment. The owner has asked you to help publish it using the owner's connected GitHub and Cloudflare accounts. First inspect the full repository and its existing documentation, then proceed carefully through the steps below.

## Project context

This is a Windows 11 / Node.js project for a one-person UK digital services agency. It includes a Cloudflare Worker and D1, an owner dashboard, a public enquiry/site flow, agents, approvals, quote and invoice flows, and deployment scripts. The project documentation says its included Node-based test suite covers the real Worker logic against a local D1 stand-in; it also says Windows deployment, real Cloudflare deployment, live Workers AI, and Discord are not yet verified. Treat those as claims to check, not guarantees.

## Work to do

1. Inspect the source and docs for security and deployment blockers. Focus on authentication/session handling, authorization, setup/reset flows, validation and injection, CSRF/CORS, public form abuse, secrets, approval boundaries, D1 migrations, GitHub workflows, Worker routes, and Cloudflare configuration.
2. Run the documented tests and build on the available environment. Record exact commands, runtime versions, and results. Fix reproducible blockers in the project and add regression checks where useful. Do not report unrun checks as passed.
3. Review the Windows PowerShell setup and deployment scripts. Make Windows 11 steps clear and reliable; do not assume Linux-only prerequisites.
4. Use the connected GitHub repository if the owner has selected an existing Fox Digital repository. Keep the existing repository history and branch conventions. Do not create a public repository, rewrite history, force-push, or publish secrets. If the destination repository is ambiguous, report the choices and stop before writing to GitHub.
5. Prepare Cloudflare deployment using the documented Worker and D1 approach. Before changing remote resources, inspect the target account, existing Worker, D1 database and domain configuration. Reuse the intended existing resources where clear. Do not delete resources, change DNS, enable paid services, or incur costs without asking the owner first.
6. Keep owner approval required for sending messages, publishing marketing, accepting quotes/payments, or other external business actions. A generated website or a successful build is not the same as a live deployment.
7. If Cloudflare deployment is authorized and all required target resources are unambiguous, deploy and verify the public health/status route plus owner sign-in/setup and a safe lead-to-draft flow. Never expose credentials, cookies, tokens, customer data, or personal addresses in logs or the report.

## Report back

Provide a concise summary of changes, exact tests and outcomes, GitHub repository/branch/commit if changed, Cloudflare Worker URL and verification performed if deployed, any migrations applied, known limitations, and any action requiring the owner's decision. Distinguish local tests, remote deployment, and live third-party integrations. Do not call a feature working unless it was exercised.
