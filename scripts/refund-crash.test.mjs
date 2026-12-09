import test from "node:test";
import assert from "node:assert/strict";

/**
 * Simulates recoverable accounting refund protocol:
 * claim row (PK) → capacity UPDATE → payment INSERT → ledgered
 * Crash between capacity and payment leaves status=claimed; recovery completes or releases.
 */
function makeStore() {
  let accounting_refunded = 0;
  const collected = 1000;
  const claims = new Map();
  const payments = new Map();
  return {
    collected,
    get refunded() {
      return accounting_refunded;
    },
    insertClaim(id, amount) {
      if (claims.has(id)) return false;
      claims.set(id, { amount, status: "claimed" });
      return true;
    },
    claimCapacity(amount) {
      if (accounting_refunded + amount <= collected) {
        accounting_refunded += amount;
        return true;
      }
      return false;
    },
    releaseCapacity(amount) {
      accounting_refunded = Math.max(0, accounting_refunded - amount);
    },
    insertPayment(id, amount) {
      if (payments.has(id)) throw new Error("duplicate payment id");
      payments.set(id, -amount);
    },
    hasPayment(id) {
      return payments.has(id);
    },
    markLedgered(id) {
      const c = claims.get(id);
      if (c) c.status = "ledgered";
    },
    markReleased(id) {
      const c = claims.get(id);
      if (c) c.status = "released";
    },
    claimStatus(id) {
      return claims.get(id)?.status;
    },
  };
}

function recover(store, id, amount) {
  if (store.hasPayment(id)) {
    store.markLedgered(id);
    return "ledgered";
  }
  try {
    store.insertPayment(id, amount);
    store.markLedgered(id);
    return "completed";
  } catch {
    store.releaseCapacity(amount);
    store.markReleased(id);
    return "released";
  }
}

test("crash after capacity before payment: recovery completes ledger", () => {
  const s = makeStore();
  assert.equal(s.insertClaim("refund-a", 400), true);
  assert.equal(s.claimCapacity(400), true);
  // crash — no payment yet
  assert.equal(s.hasPayment("refund-a"), false);
  assert.equal(recover(s, "refund-a", 400), "completed");
  assert.equal(s.hasPayment("refund-a"), true);
  assert.equal(s.claimStatus("refund-a"), "ledgered");
  assert.equal(s.refunded, 400);
});

test("capacity denied releases claim without payment", () => {
  const s = makeStore();
  s.insertClaim("refund-a", 600);
  s.claimCapacity(600);
  s.insertPayment("refund-a", 600);
  s.markLedgered("refund-a");
  assert.equal(s.insertClaim("refund-b", 600), true);
  assert.equal(s.claimCapacity(600), false);
  s.markReleased("refund-b");
  assert.equal(s.refunded, 600);
  assert.equal(s.hasPayment("refund-b"), false);
});

test("duplicate payment id is rejected (PK uniqueness)", () => {
  const s = makeStore();
  s.insertPayment("refund-x", 100);
  assert.throws(() => s.insertPayment("refund-x", 100));
});
