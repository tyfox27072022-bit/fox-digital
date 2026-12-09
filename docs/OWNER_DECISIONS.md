# Decisions only the owner can make

Researched 8 December 2026. Check the linked pages before acting. This is not legal or tax advice.

1. **Release this branch.** See Release in RUNBOOK.md.
2. **Public personal details.** The site and this public repository show your legal name and home or business address (`site.config.json`, git history). A sole trader trading under a business name must give their name and a business address on invoices and similar paperwork, so full anonymity is not possible. A paid service address is an option; making the repository private hides the file but not the website.
3. **ICO fee.** Likely applies. Tier 1 is reported as £52 a year (£47 by direct debit). Self-assessment: https://ico.org.uk/fee-self-assessment
4. **HMRC.** Register for Self Assessment once you earn more than £1,000 in a tax year: https://www.gov.uk/become-sole-trader . Keep records from the start.
5. **Payments on customers' websites.** Not built. Suggested: Stripe Connect where Stripe sets pricing and bills each connected business (listed as no platform fee). If Fox Digital sets pricing: £2 per active account a month plus 0.25% + 10p per payout. https://stripe.com/gb/connect/pricing . Card fees still apply. Simplest alternative: each client uses their own Stripe Payment Links. Decide the model and who handles refunds and disputes before any code.
6. **Customer accounts.** Recommended: keep private links for now (no passwords to protect). Revisit when customers ask for a login.
7. **Email sending and lost links.** Needs a provider and, normally, a domain you own. Until then send by hand.
8. **Custom domains.** The Cloudflare account has no domains, and activation is a manual step. Automating it needs a domain and a check of current Cloudflare for SaaS terms.
9. **Turnaround times.** The site says the quote gives the date. Set standard times per service if you want them published.
10. **Stripe test.** Run a full test-mode purchase, webhook, cancellation and refund in a separate test setup without touching live keys.
11. **Legal review** of terms and privacy, especially consumer cancellation rights for paid-online orders.
12. **Marketing.** Free listings and social accounts must be created by you.
