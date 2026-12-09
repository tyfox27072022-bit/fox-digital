// The only place where gated actions actually take effect.
import { q, all, one, run, uid, now, addDays, auditStmt, approvalStmt, httpsUrl, text, fail, isStopped } from './lib.js';
import { draftInvoice, projectStmt, parseLead } from './agents.js';
import { projectType } from './builders.js';
import { hasSignoff } from './versions.js';

async function syncInvoiceRefundStatus(env, invoiceId) {
  const inv = await one(env, 'SELECT accounting_refunded FROM invoices WHERE id=?', invoiceId);
  const collected = await one(
    env,
    'SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id=? AND amount > 0',
    invoiceId,
  );
  const refunded = Number(inv?.accounting_refunded || 0);
  const totalCollected = Number(collected?.total || 0);
  if (refunded >= totalCollected && totalCollected > 0) {
    await run(env, "UPDATE invoices SET status='refunded' WHERE id=?", invoiceId);
  } else if (refunded > 0) {
    await run(env, "UPDATE invoices SET status='partially_refunded' WHERE id=?", invoiceId);
  }
}

/**
 * Finish a claim that reserved capacity but may be missing the payments row
 * (Worker crash between capacity UPDATE and payment INSERT).
 */
async function completeOrReleaseClaim(env, paymentId, invoiceId, amount, reference) {
  const pay = await one(env, 'SELECT id FROM payments WHERE id=?', paymentId);
  if (pay) {
    await run(env, "UPDATE accounting_refund_claims SET status='ledgered' WHERE payment_id=? AND status='claimed'", paymentId);
    await syncInvoiceRefundStatus(env, invoiceId);
    return;
  }
  // Capacity was taken; write ledger row. payments.id is PRIMARY KEY → unique.
  try {
    await run(
      env,
      "INSERT INTO payments (id, invoice_id, amount, method, reference, created_at) VALUES (?,?,?,'accounting_refund',?,?)",
      paymentId,
      invoiceId,
      -amount,
      `accounting_only:${String(reference || '').slice(0, 100)}`,
      now(),
    );
    await run(env, "UPDATE accounting_refund_claims SET status='ledgered' WHERE payment_id=?", paymentId);
    await syncInvoiceRefundStatus(env, invoiceId);
  } catch (e) {
    // Cannot ledger — release capacity and mark claim released so capacity is not stuck forever.
    await run(
      env,
      'UPDATE invoices SET accounting_refunded = accounting_refunded - ? WHERE id = ? AND accounting_refunded >= ?',
      amount,
      invoiceId,
      amount,
    );
    await run(env, "UPDATE accounting_refund_claims SET status='released' WHERE payment_id=?", paymentId);
    throw e;
  }
}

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
    if (!quote || !['draft', 'sent'].includes(quote.status)) fail(409, 'Quote is no longer open');
    const lead = parseLead(await one(env, 'SELECT * FROM leads WHERE id=?', quote.lead_id));
    const customerId = lead.customer_id || uid();
    const type = projectType(lead.service_type) || JSON.parse(a.payload).type;
    if (!type) fail(400, 'Choose a project type for this lead first');
    await env.DB.batch([
      q(env, 'INSERT OR IGNORE INTO customers (id, lead_id, business_name, contact_name, email, created_at) VALUES (?,?,?,?,?,?)', customerId, lead.id, lead.business_name, lead.contact_name, lead.email, now()),
      q(env, "UPDATE quotes SET status='accepted', updated_at=? WHERE id=?", now(), quote.id),
      q(env, "UPDATE quotes SET status='superseded', updated_at=? WHERE lead_id=? AND id!=?", now(), lead.id, quote.id),
      q(env, "UPDATE leads SET stage='won', customer_id=?, updated_at=? WHERE id=?", customerId, now(), lead.id),
      projectStmt(env, { ...lead, customer_id: customerId }, type),
      q(env, 'UPDATE projects SET customer_id=?, updated_at=? WHERE lead_id=?', customerId, now(), lead.id),
    ]);
    if (quote.deposit) {
      const p = await one(env, 'SELECT id FROM projects WHERE lead_id=?', lead.id);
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
    const p = await one(env, 'SELECT * FROM projects WHERE id=?', a.ref_id);
    if (!p || p.status !== 'ready') fail(409, 'Project must pass QA before handover');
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
    const stmts = [q(env, "UPDATE projects SET status='delivered', updated_at=? WHERE id=?", now(), p.id)];
    if (!signedOff) stmts.push(auditStmt(env, 'owner', 'project.approval_recorded_outside_portal', p.id));
    if (url) stmts.push(q(env, 'INSERT INTO website_deployments (id, project_id, url, host, created_at) VALUES (?,?,?,?,?)', uid(), p.id, url, new URL(url).hostname, now()));
    await env.DB.batch(stmts);
    await draftInvoice(env, p.id, 'final');
  },

  async issue_invoice(env, a) {
    const s = Object.fromEntries((await all(env, "SELECT key, value FROM settings")).map((r) => [r.key, r.value]));
    if (!s.legal_name || !s.business_address) fail(409, 'Add your legal name and business address in Settings before issuing invoices');
    if (!(s.bank_account_number && s.bank_sort_code) && !s.stripe_link) fail(409, 'Add bank details or a Stripe Payment Link in Settings first');
    const r = await run(env, "UPDATE invoices SET status='issued', issued_at=?, due_at=? WHERE id=? AND status='draft'", now(), addDays(7), a.ref_id);
    if (!r.meta.changes) fail(409, 'Invoice is not a draft');
  },

  async refund(env, a) {
    const { amount, reference } = JSON.parse(a.payload);
    if (!Number.isInteger(amount) || amount <= 0) fail(400, 'Refund amount must be a positive integer of pence');
    const paymentId = `refund-${a.id}`;
    const refNote = `accounting_only:${String(reference || '').slice(0, 100)}`;

    const existingPay = await one(env, 'SELECT id FROM payments WHERE id=?', paymentId);
    if (existingPay) {
      await run(env, "UPDATE accounting_refund_claims SET status='ledgered' WHERE payment_id=? AND status='claimed'", paymentId);
      await syncInvoiceRefundStatus(env, a.ref_id);
      return;
    }

    const existingClaim = await one(env, 'SELECT * FROM accounting_refund_claims WHERE payment_id=?', paymentId);
    if (existingClaim) {
      if (existingClaim.status === 'ledgered') {
        await syncInvoiceRefundStatus(env, a.ref_id);
        return;
      }
      if (existingClaim.status === 'claimed') {
        await completeOrReleaseClaim(env, paymentId, a.ref_id, Number(existingClaim.amount), reference);
        return;
      }
      // released — fall through to a fresh attempt only if capacity available
    }

    // 1) Reserve unique operation id (no capacity yet).
    const claimIns = await run(
      env,
      "INSERT OR IGNORE INTO accounting_refund_claims (payment_id, invoice_id, amount, status, created_at) VALUES (?,?,?,'claimed',?)",
      paymentId,
      a.ref_id,
      amount,
      now(),
    );
    if (!claimIns?.meta?.changes) {
      // Lost race on same payment_id — recover that claim.
      const again = await one(env, 'SELECT * FROM accounting_refund_claims WHERE payment_id=?', paymentId);
      if (again?.status === 'claimed') {
        await completeOrReleaseClaim(env, paymentId, a.ref_id, Number(again.amount), reference);
        return;
      }
      if (again?.status === 'ledgered' || (await one(env, 'SELECT id FROM payments WHERE id=?', paymentId))) {
        await syncInvoiceRefundStatus(env, a.ref_id);
        return;
      }
    }

    // 2) Capacity claim (atomic conditional UPDATE).
    const cap = await run(
      env,
      `UPDATE invoices
       SET accounting_refunded = accounting_refunded + ?
       WHERE id = ?
         AND accounting_refunded + ? <= (
           SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_id = ? AND amount > 0
         )`,
      amount,
      a.ref_id,
      amount,
      a.ref_id,
    );
    if (!cap?.meta?.changes) {
      await run(env, "UPDATE accounting_refund_claims SET status='released' WHERE payment_id=? AND status='claimed'", paymentId);
      fail(409, 'Accounting refund exceeds remaining collected balance (or concurrent claim lost)');
    }

    // 3) Ledger payment + mark claim. If process dies here, retry completes via completeOrReleaseClaim.
    try {
      await run(
        env,
        "INSERT INTO payments (id, invoice_id, amount, method, reference, created_at) VALUES (?,?,?,'accounting_refund',?,?)",
        paymentId,
        a.ref_id,
        -amount,
        refNote,
        now(),
      );
      await run(env, "UPDATE accounting_refund_claims SET status='ledgered' WHERE payment_id=?", paymentId);
    } catch (e) {
      await completeOrReleaseClaim(env, paymentId, a.ref_id, amount, reference);
      throw e;
    }

    await syncInvoiceRefundStatus(env, a.ref_id);
    await auditStmt(env, 'owner', 'invoice.accounting_refund', `${a.ref_id}:${amount}:ledger_only_not_stripe`).run();
  },

  async spend(env, a) {
    await run(env, "UPDATE expenses SET status='approved' WHERE id=?", a.ref_id);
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
  // Absolute operating policy: never issue refunds or approve spending.
  if (approve && a.type === 'refund') fail(403, 'Refunds are permanently disabled by the Fox Digital operating policy');
  if (approve && a.type === 'spend') fail(403, 'Spending is permanently disabled by the Fox Digital operating policy');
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
