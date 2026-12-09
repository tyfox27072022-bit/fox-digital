import test from "node:test";
import assert from "node:assert/strict";

/** Models invoices.accounting_refunded conditional UPDATE + payment insert. */
function makeInvoice(collectedPositive = 1000) {
  let accounting_refunded = 0;
  const payments = [{ id: "pay1", amount: collectedPositive }];
  return {
    payments,
    get refunded() {
      return accounting_refunded;
    },
    claim(amount) {
      if (accounting_refunded + amount <= collectedPositive) {
        accounting_refunded += amount;
        return { changes: 1 };
      }
      return { changes: 0 };
    },
    accountingRefund(approvalId, amount) {
      const paymentId = "refund-" + approvalId;
      if (payments.some((p) => p.id === paymentId)) return { ok: true, already: true };
      const claim = this.claim(amount);
      if (!claim.changes) return { ok: false, reason: "capacity" };
      payments.push({ id: paymentId, amount: -amount });
      return { ok: true, already: false, refunded: accounting_refunded };
    },
  };
}

test("two full refunds with different approval ids: only one claims capacity", () => {
  const inv = makeInvoice(1000);
  const a = inv.accountingRefund("appr-a", 1000);
  const b = inv.accountingRefund("appr-b", 1000);
  assert.equal(a.ok, true);
  assert.equal(b.ok, false);
  assert.equal(inv.refunded, 1000);
  assert.equal(inv.payments.filter((p) => p.amount < 0).length, 1);
});

test("partial concurrent refunds sum to collected only", () => {
  const inv = makeInvoice(1000);
  assert.equal(inv.accountingRefund("a", 600).ok, true);
  assert.equal(inv.accountingRefund("b", 600).ok, false);
  assert.equal(inv.accountingRefund("c", 400).ok, true);
  assert.equal(inv.refunded, 1000);
});

test("idempotent same approval id does not double capacity", () => {
  const inv = makeInvoice(500);
  assert.equal(inv.accountingRefund("same", 200).ok, true);
  assert.equal(inv.accountingRefund("same", 200).already, true);
  assert.equal(inv.refunded, 200);
});
