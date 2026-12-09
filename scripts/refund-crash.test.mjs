import test from "node:test";
import assert from "node:assert/strict";

/**
 * Model of the D1 protocol:
 * claim → atomic [capacity UPDATE + claimed→reserved] → payment row → ledgered.
 * D1 batch commits both reservation statements or neither.
 */
function makeStore(collected = 1000) {
  let refunded = 0;
  const claims = new Map();
  const payments = new Map();
  return {
    get refunded() { return refunded; },
    get payments() { return payments; },
    insertClaim(id, invoiceId, amount) {
      if (claims.has(id)) return false;
      claims.set(id, { invoiceId, amount, status: "claimed" });
      return true;
    },
    reserveAtomically(id) {
      const c = claims.get(id);
      if (!c || c.status !== "claimed") return false;
      if (refunded + c.amount > collected) {
        c.status = "released";
        return false;
      }
      // Represents the two statements inside one D1 transaction.
      refunded += c.amount;
      c.status = "reserved";
      return true;
    },
    release(id) {
      const c = claims.get(id);
      if (!c || c.status !== "reserved") return false;
      refunded -= c.amount;
      c.status = "released";
      return true;
    },
    insertPayment(id) {
      if (payments.has(id)) throw new Error("duplicate payment id");
      const c = claims.get(id);
      if (!c || c.status !== "reserved") throw new Error("capacity not reserved");
      payments.set(id, { amount: -c.amount });
    },
    markLedgered(id) {
      const c = claims.get(id);
      if (c) c.status = "ledgered";
    },
    status(id) { return claims.get(id)?.status; },
    claim(id) { return claims.get(id); },
  };
}

function recover(store, id) {
  const c = store.claim(id);
  if (!c) throw new Error("missing claim");
  if (store.payments.has(id)) {
    store.markLedgered(id);
    return "ledgered";
  }
  if (c.status === "claimed") {
    if (!store.reserveAtomically(id)) return "released";
  }
  if (store.status(id) !== "reserved") return store.status(id);
  store.insertPayment(id);
  store.markLedgered(id);
  return "completed";
}

test("crash after claim creation but before reservation: retry reserves before ledgering", () => {
  const s = makeStore();
  s.insertClaim("refund-a", "invoice-a", 400);
  assert.equal(s.refunded, 0);
  assert.equal(s.status("refund-a"), "claimed");
  assert.equal(recover(s, "refund-a"), "completed");
  assert.equal(s.refunded, 400);
  assert.equal(s.payments.has("refund-a"), true);
  assert.equal(s.status("refund-a"), "ledgered");
});

test("crash after atomic reservation but before payment: recovery completes without reserving twice", () => {
  const s = makeStore();
  s.insertClaim("refund-a", "invoice-a", 400);
  assert.equal(s.reserveAtomically("refund-a"), true);
  // Crash here: capacity is reserved, payment row is absent.
  assert.equal(s.refunded, 400);
  assert.equal(s.status("refund-a"), "reserved");
  assert.equal(recover(s, "refund-a"), "completed");
  assert.equal(s.refunded, 400);
  assert.equal(s.payments.has("refund-a"), true);
  assert.equal(s.status("refund-a"), "ledgered");
});

test("crash after payment insert but before ledgered marker is idempotently repaired", () => {
  const s = makeStore();
  s.insertClaim("refund-a", "invoice-a", 300);
  s.reserveAtomically("refund-a");
  s.insertPayment("refund-a");
  // Retry sees the durable payment marker and must not reserve again.
  assert.equal(recover(s, "refund-a"), "ledgered");
  assert.equal(s.refunded, 300);
  assert.equal(s.payments.size, 1);
});

test("two different approvals cannot reserve more than the collected balance", () => {
  const s = makeStore(1000);
  s.insertClaim("refund-a", "invoice-a", 700);
  s.insertClaim("refund-b", "invoice-a", 700);
  assert.equal(s.reserveAtomically("refund-a"), true);
  assert.equal(s.reserveAtomically("refund-b"), false);
  assert.equal(s.refunded, 700);
  assert.equal(s.status("refund-b"), "released");
  assert.equal(s.payments.size, 0);
});

test("failed ledger insertion releases reserved capacity exactly once", () => {
  const s = makeStore();
  s.insertClaim("refund-a", "invoice-a", 450);
  s.reserveAtomically("refund-a");
  assert.equal(s.release("refund-a"), true);
  assert.equal(s.release("refund-a"), false);
  assert.equal(s.refunded, 0);
  assert.equal(s.status("refund-a"), "released");
});

test("repeated recovery after completion never double-counts", () => {
  const s = makeStore();
  s.insertClaim("refund-a", "invoice-a", 200);
  assert.equal(recover(s, "refund-a"), "completed");
  assert.equal(recover(s, "refund-a"), "ledgered");
  assert.equal(s.refunded, 200);
  assert.equal(s.payments.size, 1);
});
