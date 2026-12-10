import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { balances, buildClinicJournal, type PostingInput } from "./clinic-posting-map";

const day = (n: number) => new Date(Date.UTC(2027, 0, n, 10));
const input = (p: Partial<PostingInput>): PostingInput => ({ invoices: [], payments: [], deposits: [], settlements: [], refunds: [], ...p });
const invoice = (o: Partial<PostingInput["invoices"][number]> = {}) => ({ id: "inv", currency: "EGP", totalMinor: 100_000, hasPayer: false, claimedMinor: null, encounterId: "enc", appointmentId: "apt", closedAt: day(2), issuedAt: day(2), ...o });
const payment = (id: string, amountMinor: number, at = day(3), method = "CASH") => ({ id, invoiceId: "inv", currency: "EGP", at, allocations: [{ id: `${id}a`, method, amountMinor }] });
const balanced = (r: ReturnType<typeof buildClinicJournal>) => {
  for (const e of r.entries) assert.equal(e.lines.reduce((a, l) => a + l.debitMinor - l.creditMinor, 0), 0, e.key);
  assert.equal(new Set(r.entries.map((e) => e.key)).size, r.entries.length, "one business event posts once");
};

describe("ADR-113 Clinic posting map", () => {
  it("self-pay: revenue when the visit is closed, collection clears the receivable and adds no revenue", () => {
    const r = buildClinicJournal(input({ invoices: [invoice()], payments: [payment("p", 100_000)] }));
    balanced(r);
    assert.deepEqual(balances(r.entries).EGP, { PATIENT_RECEIVABLE: 0, SERVICE_REVENUE: -100_000, CASH: 100_000 });
  });

  it("insured: split at delivery, a short remittance leaves the rest with the payer and nothing moves to the patient", () => {
    const r = buildClinicJournal(
      input({
        invoices: [invoice({ hasPayer: true, claimedMinor: 80_000 })],
        payments: [payment("p", 20_000)],
        settlements: [{ id: "s1", invoiceId: "inv", currency: "EGP", amountMinor: 70_000, kind: "APPLY", reversesId: null, at: day(20) }],
      }),
    );
    balanced(r);
    assert.deepEqual(balances(r.entries).EGP, { PATIENT_RECEIVABLE: 0, PAYER_RECEIVABLE: 10_000, SERVICE_REVENUE: -100_000, CASH: 20_000, BANK: 70_000 });
    assert.deepEqual(r.payerReceivables, [{ invoiceId: "inv", currency: "EGP", openedMinor: 80_000, stillOpenMinor: 10_000 }]);
  });

  it("overpayment is a liability, and a reversal swaps the original and names it", () => {
    const base = { invoices: [invoice({ hasPayer: true, claimedMinor: 80_000 })], settlements: [{ id: "s1", invoiceId: "inv", currency: "EGP", amountMinor: 90_000, kind: "APPLY", reversesId: null, at: day(20) }] };
    assert.equal(balances(buildClinicJournal(input(base)).entries).EGP!.UNALLOCATED_RECEIPTS, -10_000);
    const r = buildClinicJournal(input({ ...base, settlements: [...base.settlements, { id: "s2", invoiceId: "inv", currency: "EGP", amountMinor: -90_000, kind: "REVERSAL", reversesId: "s1", at: day(21) }] }));
    balanced(r);
    assert.equal(r.entries.at(-1)!.reverses, "settlement:s1");
    assert.equal(balances(r.entries).EGP!.PAYER_RECEIVABLE, 80_000);
    assert.equal(balances(r.entries).EGP!.BANK, 0);
  });

  it("money before the visit is closed is a deposit, applied on the delivery date", () => {
    const r = buildClinicJournal(input({ invoices: [invoice({ closedAt: day(5) })], deposits: [{ id: "d", appointmentId: "apt", paymentId: null, currency: "EGP", amountMinor: 30_000, method: "CASH", status: "APPLIED", paidAt: day(1), releasedAt: null }] }));
    balanced(r);
    assert.deepEqual(r.entries.map((e) => [e.event, e.at.getUTCDate()]), [["DEPOSIT_BEFORE_DELIVERY", 1], ["SERVICE_DELIVERY", 5], ["DEPOSIT_APPLIED", 5]]);
    assert.deepEqual(balances(r.entries).EGP, { CASH: 30_000, CUSTOMER_DEPOSITS: 0, PATIENT_RECEIVABLE: 70_000, SERVICE_REVENUE: -100_000 });
  });

  it("a refund posts only when someone other than the requester approved it", () => {
    const refund = { id: "r", currency: "EGP", amountMinor: 100_000, method: "CASH", status: "COMPLETED", requestedBy: "a", approvedBy: "b" as string | null, at: day(9) };
    const ok = buildClinicJournal(input({ invoices: [invoice()], payments: [payment("p", 100_000)], refunds: [refund] }));
    balanced(ok);
    assert.deepEqual(balances(ok.entries).EGP, { PATIENT_RECEIVABLE: 0, SERVICE_REVENUE: -100_000, CASH: 0, REFUNDS_AND_RETURNS: 100_000, REFUNDS_PAYABLE: 0 });
    const own = buildClinicJournal(input({ refunds: [{ ...refund, approvedBy: "a" }] }));
    assert.equal(own.entries.length, 0);
    assert.equal(own.exceptions[0]!.code, "REFUND_WITHOUT_A_SECOND_APPROVER");
  });

  it("what the rules do not cover posts nothing and is listed", () => {
    const r = buildClinicJournal(input({ invoices: [invoice({ id: "a", closedAt: null }), invoice({ id: "b", encounterId: null }), invoice({ id: "c", hasPayer: true })] }));
    assert.equal(r.entries.length, 0);
    assert.deepEqual(r.exceptions.map((e) => e.code), ["VISIT_NOT_CLOSED", "INVOICE_NOT_LINKED_TO_A_VISIT", "PAYER_SPLIT_UNKNOWN"]);
  });
});
