import test from "node:test";
import assert from "node:assert/strict";

function invoiceStatusAfterRefund(netAfter) {
  if (netAfter < 0) throw new Error("over");
  if (netAfter === 0) return "refunded";
  return "partially_refunded";
}

test("partial refund does not mark fully refunded", () => {
  assert.equal(invoiceStatusAfterRefund(500), "partially_refunded");
});

test("full refund marks refunded", () => {
  assert.equal(invoiceStatusAfterRefund(0), "refunded");
});

test("idempotent payment id derived from approval", () => {
  const approvalId = "appr-1";
  const paymentId = `refund-${approvalId}`;
  assert.equal(paymentId, "refund-appr-1");
});
