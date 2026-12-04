/** CM07 derivation rules (SHADOW): charge from unit price or receipt line, paid from payments or receipt lines, credits, status, exact minor units. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeInvoiceState, lineChargeMinor } from "./invoice-lifecycle";

const receipt = (amountPaid: number) => ({ amountPaid, quantity: 1, unitPrice: null, discountPercent: 0, taxPercent: 0 });
const priced = (quantity: number, unitPrice: number, discountPercent = 0, taxPercent = 0, amountPaid = 0) => ({ amountPaid, quantity, unitPrice, discountPercent, taxPercent });

describe("CM07 invoice status and balance (derived)", () => {
  it("a receipt-style invoice (today's default) is PAID with zero balance", () => {
    const s = computeInvoiceState({ lines: [receipt(300), receipt(150.5)], paymentAllocations: [], creditNotes: [] });
    assert.deepEqual(s, { chargedMinor: 45050, paidMinor: 45050, creditedMinor: 0, balanceMinor: 0, status: "PAID", paidSource: "RECEIPT_LINES" });
  });
  it("a priced line: quantity x price less discount, rounded once; prices are VAT-inclusive, so the tax percent is never added", () => {
    assert.equal(lineChargeMinor(priced(3, 33.33, 10, 14)), Math.round(3 * 33.33 * 0.9 * 100));
    assert.equal(lineChargeMinor(priced(1, 0.005)), 1, "half-up at the end");
  });
  it("the stored line shape (unit price 450, tax 14%, paid 450) is PAID, not part paid", () => {
    const s = computeInvoiceState({ lines: [priced(1, 450, 0, 14, 450)], paymentAllocations: [], creditNotes: [] });
    assert.deepEqual([s.status, s.chargedMinor, s.balanceMinor], ["PAID", 45000, 0]);
  });
  it("payments replace the receipt lines as the paid source; part paid, paid, overpaid", () => {
    const lines = [priced(1, 1000)];
    assert.equal(computeInvoiceState({ lines, paymentAllocations: [], creditNotes: [] }).status, "ISSUED");
    const part = computeInvoiceState({ lines, paymentAllocations: [400, 100], creditNotes: [] });
    assert.deepEqual([part.status, part.balanceMinor, part.paidSource], ["PART_PAID", 50000, "PAYMENTS"]);
    assert.equal(computeInvoiceState({ lines, paymentAllocations: ["1000.00"], creditNotes: [] }).status, "PAID");
    assert.deepEqual([computeInvoiceState({ lines, paymentAllocations: [1200], creditNotes: [] }).status, computeInvoiceState({ lines, paymentAllocations: [1200], creditNotes: [] }).balanceMinor], ["OVERPAID", -20000]);
  });
  it("a credit note settles the rest (CREDITED) or reduces the balance (PART_PAID)", () => {
    const lines = [priced(1, 1000)];
    assert.equal(computeInvoiceState({ lines, paymentAllocations: [600], creditNotes: [400] }).status, "CREDITED");
    assert.equal(computeInvoiceState({ lines, paymentAllocations: [], creditNotes: [1000] }).status, "CREDITED", "fully credited (void through a credit note)");
    assert.deepEqual([computeInvoiceState({ lines, paymentAllocations: [], creditNotes: [300] }).status, computeInvoiceState({ lines, paymentAllocations: [], creditNotes: [300] }).balanceMinor], ["PART_PAID", 70000]);
  });
});
