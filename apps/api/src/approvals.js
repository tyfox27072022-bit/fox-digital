// The only place where gated actions actually take effect.
import { q, all, one, run, uid, now, addDays, auditStmt, approvalStmt, httpsUrl, text, fail, isStopped } from './lib.js';
import { draftInvoice, projectStmt, parseLead, stableUid } from './agents.js';
import { projectType } from './builders.js';
import { hasSignoff } from './versions.js';

const EFFECTS = {
  async external_message(env, a) {
    // Nothing is sent automatically: the owner sends it from their own email.
    const m = await one(env, 'SELECT m.*, c.lead_id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?', a.ref_id);
    if (!m) fail(409, 'Message no longer exists');
    const stmts = [q(env, "UPDATE messages SET status='approved' WHERE id=?", m.id)];
    const { quoteId } = JSON.parse(a.payload);
    if (quoteId) stmts.push(q(env, "UPDATE quotes SET status='sent', updated_at=? WHERE id=? AND status='draft'", now(), quoteId),
      q(env, "UPDATE leads SET stage='quoted', updated_at=? WHERE id=? AND stage IN ('new','qualified')", now(), m.lead_id));
    await env.DB.batch(stmts);
  },

  // Accepting a customer also records their acceptance of the quote.
  async accept_customer(env, a) {
    const quote = await one(env, 'SELECT * FROM quotes WHERE id=?', a.ref_id);
    // A previous attempt may have committed customer/project acceptance but
    // failed while drafting the deposit invoice. Treat that state as a
    // recoverable continuation rather than rejecting the retry.
    if (!quote || !['draft', 'sent', 'accepted'].includes(quote.status)) fail(409, 'Quote is no longer open');
    const alreadyAccepted = quote.status === 'accepted';
    const lead = parseLead(await one(env, 'SELECT * FROM leads WHERE id=?', quote.lead_id));
    const customerId = lead.customer_id || uid();
    const type = projectType(lead.service_type) || JSON.parse(a.payload).type;
    if (!type) fail(400, 'Choose a project type for this lead first');
    if (!alreadyAccepted) {
      await env.DB.batch([
        q(env, 'INSERT OR IGNORE INTO customers (id, lead_id, business_name, contact_name, email, created_at) VALUES (?,?,?,?,?,?)', customerId, lead.id, lead.business_name, lead.contact_name, lead.email, now()),
        q(env, "UPDATE quotes SET status='accepted', updated_at=? WHERE id=? AND status IN ('draft','sent')", now(), quote.id),
        q(env, "UPDATE quotes SET status='superseded', updated_at=? WHERE lead_id=? AND id!=?", now(), lead.id, quote.id),
        q(env, "UPDATE leads SET stage='won', customer_id=?, updated_at=? WHERE id=?", customerId, now(), lead.id),
        projectStmt(env, { ...lead, customer_id: customerId }, type, await stableUid(`hot-lead-project:${lead.id}`)),
        q(env, 'UPDATE projects SET customer_id=?, updated_at=? WHERE lead_id=?', customerId, now(), lead.id),
      ]);
    }
    if (quote.deposit) {
      const p = await one(env, 'SELECT id FROM projects WHERE lead_id=?', lead.id);
      if (!p) fail(409, 'Accepted quote has no project; manual recovery is required');
      await draftInvoice(env, p.id, 'deposit');
    }
  },

  async contract(env, a) {
    await run(env, "INSERT INTO lead_interactions (id, lead_id, kind, detail, created_at) VALUES (?,?,'contract',?,?)", uid(), a.ref_id, `Contract approved: ${JSON.parse(a.payload).summary}`, now());
  },

  async publish_content(env, a) {
    await run(env, "UPDATE marketing_content SET status='approved' WHERE id=? AND status='draft'", a.ref_id);
  },

  async deploy_handover(env, a, input) {
    let p = await one(env, 'SELECT * FROM projects WHERE id=?', a.ref_id);
    if (!p || !['ready', 'delivered'].includes(p.status)) fail(409, 'Project must pass QA before handover');
    if (!p.customer_id) fail(409, 'Accept the customer first');
    // If delivery committed but final invoice drafting failed, retry only the
    // missing idempotent invoice step. Do not create a second deployment.
    if (p.status === 'delivered') {
      await draftInvoice(env, p.id, 'final');
      return;
    }

    // Handover competes with builds, QA, edits and restores. Own the same
    // project lease before checking sign-off or changing delivery state.
    const claimToken = uid();
    const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const claim = await run(env, `UPDATE projects SET build_claim_token=?,build_locked_at=?
      WHERE id=? AND status='ready'
        AND (build_claim_token IS NULL OR build_locked_at IS NULL OR build_locked_at < ?)`,
    claimToken, now(), p.id, staleBefore);
    if (!claim.meta.changes) fail(409, 'Another project operation currently owns this project. Retry after it finishes.');

    try {
      p = await one(env, 'SELECT * FROM projects WHERE id=? AND build_claim_token=?', a.ref_id, claimToken);
      if (!p || p.status !== 'ready') fail(409, 'Project handover lease expired or project is no longer ready.');
      if (!p.customer_id) fail(409, 'Accept the customer first');
      const report = JSON.parse(p.qa_report);
      if (report.warnings.length && input.acknowledgeWarnings !== true) fail(409, `Acknowledge QA warnings first: ${report.warnings.join('; ')}`);
      const url = httpsUrl(input.liveUrl, 'Live URL');
      if (p.type === 'website' && !url) fail(400, 'Enter the live https:// URL of the deployed site');
      const deposit = await one(env, "SELECT status FROM invoices WHERE project_id=? AND kind='deposit'", p.id);
      if (deposit && deposit.status !== 'paid' && input.allowUnpaidDeposit !== true) fail(409, 'The deposit invoice is not recorded as paid');
      // A website needs the customer's sign-off of exactly these files, or the owner's record that it was given in writing.
      const signedOff = p.type !== 'website' || await hasSignoff(env, p.id);
      if (!signedOff && input.approvedOutsidePortal !== true) fail(409, 'The customer has not approved this version. Ask them to approve it on their status page, or confirm you hold their written approval.');
      const stamp = now();
      const statements = [
        q(env, "UPDATE projects SET status='delivered',updated_at=? WHERE id=? AND status='ready' AND build_claim_token=?", stamp, p.id, claimToken),
      ];
      if (!signedOff) statements.push(auditStmt(env, 'owner', 'project.approval_recorded_outside_portal', p.id));
      if (url) statements.push(q(env, `INSERT OR IGNORE INTO website_deployments (id,project_id,url,host,created_at)
        SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND status='delivered' AND build_claim_token=?)`,
        `handover-${p.id}`, p.id, url, new URL(url).hostname, stamp, p.id, claimToken));
      statements.push(q(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', p.id, claimToken));
      const results = await env.DB.batch(statements);
      if (results[0]?.meta?.changes !== 1 || results.at(-1)?.meta?.changes !== 1) {
        fail(409, 'Project handover lease expired; delivery was not completed.');
      }
    } finally {
      await run(env, 'UPDATE projects SET build_claim_token=NULL,build_locked_at=NULL WHERE id=? AND build_claim_token=?', a.ref_id, claimToken).catch(() => {});
    }
    await draftInvoice(env, p.id, 'final');
  },

  // Approving an expense only marks a manually recorded ledger entry as reviewed.
  // It never initiates a payment, purchase, transfer or other movement of money.
  async spend(env, a) {
    const result = await run(env, "UPDATE expenses SET status='approved' WHERE id=? AND status='pending'", a.ref_id);
    if (!result.meta.changes) fail(409, 'Expense is no longer pending or does not exist');
  },

  async issue_invoice(env, a) {
    const s = Object.fromEntries((await all(env, "SELECT key, value FROM settings")).map((r) => [r.key, r.value]));
    if (!s.legal_name || !s.business_address) fail(409, 'Add your legal name and business address in Settings before issuing invoices');
    if (!(s.bank_account_number && s.bank_sort_code) && !s.stripe_link) fail(409, 'Add bank details or a Stripe Payment Link in Settings first');
    const r = await run(env, "UPDATE invoices SET status='issued', issued_at=?, due_at=? WHERE id=? AND status='draft'", now(), addDays(7), a.ref_id);
    if (!r.meta.changes) fail(409, 'Invoice is not a draft');
  },


  async setting_change(env, a) {
    const { changes } = JSON.parse(a.payload);
    await env.DB.batch(Object.entries(changes).map(([k, v]) => q(env, 'UPDATE settings SET value=? WHERE key=?', v, k)));
  },
};

const REJECT = {
  external_message: "UPDATE messages SET status='rejected' WHERE id=?",
  publish_content: "UPDATE marketing_content SET status='rejected' WHERE id=?",
  issue_invoice: "UPDATE invoices SET status='void' WHERE id=?",
  spend: "UPDATE expenses SET status='rejected' WHERE id=?",
};

export async function decide(env, id, approve, input = {}, actor = 'owner') {
  const a = await one(env, 'SELECT * FROM approvals WHERE id=?', id);
  if (!a) fail(404, 'Approval not found');
  // Refunds and money movement are disabled. Approving a spend approval only reviews
  // an expense already entered in the ledger; it does not initiate or authorise payment.
  if (approve && a.type === 'refund') fail(403, 'Refunds are permanently disabled by the Fox Digital operating policy');
  if (approve && (await isStopped(env)) && a.type !== 'setting_change') fail(423, 'Emergency stop is on. Turn it off before approving actions.');
  // Claim first so a double tap cannot run the effect twice.
  const claim = await run(env, "UPDATE approvals SET status=?, decided_at=? WHERE id=? AND status='pending'", approve ? 'approved' : 'rejected', now(), id);
  if (!claim.meta.changes) fail(409, 'This approval has already been decided');
  try {
    if (approve) await EFFECTS[a.type](env, a, input);
    else if (REJECT[a.type]) await run(env, REJECT[a.type], a.ref_id);
  } catch (e) {
    await run(env, "UPDATE approvals SET status='pending', decided_at=NULL WHERE id=?", id);
    throw e;
  }
  await auditStmt(env, actor, `approval.${approve ? 'approved' : 'rejected'}`, `${a.type}: ${text(a.title, 'title', { max: 400 })}`).run();
}
export { approvalStmt };
