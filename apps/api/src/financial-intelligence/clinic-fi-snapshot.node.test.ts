import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildClinicFiSnapshot, fiMajorToMinor } from "./clinic-fi-snapshot";

describe("clinic FI snapshot (FD05 Wave 1)", () => {
  it("separates booked vs cash and never claims statutory statements", () => {
    const snap = buildClinicFiSnapshot({
      orgRef: "org_demo",
      branchRef: "clinic_1",
      currency: "EGP",
      asOf: new Date("2026-12-08T12:00:00Z"),
      currentPeriodInvoices: [
        { currency: "EGP", totalMajor: 100, issueDate: new Date("2026-12-01") },
        { currency: "EGP", totalMajor: 50, issueDate: new Date("2026-12-05") },
      ],
      priorPeriodInvoices: [{ currency: "EGP", totalMajor: 200, issueDate: new Date("2026-11-01") }],
      currentPeriodPayments: [{ currency: "EGP", totalAmountMajor: 80, createdAt: new Date("2026-12-06") }],
      openBalances: [],
      directCostMajor: null,
    });
    assert.equal(snap.disclaimer, "not_statutory_financial_statements");
    assert.equal(snap.bookedVersusCash.bookedRevenueMinor, fiMajorToMinor(150));
    assert.equal(snap.bookedVersusCash.cashCollectedMinor, fiMajorToMinor(80));
    assert.equal(snap.bookedVersusCash.mustNotEquate, true);
    assert.equal(snap.grossMargin.grossMarginMinor, null);
    assert.equal(snap.grossMargin.label, "gross_margin_not_net_profit");
    assert.equal(snap.revenueDecline.breached, true);
    assert.ok(snap.issues.some((i) => i.ruleId === "BP.FIN.REV_DECLINE" && i.autoExecute === false));
  });

  it("ages open balances into 90+ and requires approval for the issue", () => {
    const snap = buildClinicFiSnapshot({
      orgRef: "org_demo",
      currency: "EGP",
      asOf: new Date("2026-12-08T00:00:00Z"),
      currentPeriodInvoices: [{ currency: "EGP", totalMajor: 10, issueDate: new Date("2026-12-01") }],
      priorPeriodInvoices: [{ currency: "EGP", totalMajor: 10, issueDate: new Date("2026-11-01") }],
      currentPeriodPayments: [{ currency: "EGP", totalAmountMajor: 10, createdAt: new Date("2026-12-02") }],
      openBalances: [
        { currency: "EGP", balanceMajor: 25, dueDate: new Date("2026-08-01"), payerClass: "SELF_PAY" },
        { currency: "EGP", balanceMajor: 5, dueDate: new Date("2026-12-01") },
      ],
      directCostMajor: 4,
      costCompletenessBps: 10_000,
    });
    assert.equal(snap.arAgeing.buckets["90_PLUS"], fiMajorToMinor(25));
    assert.equal(snap.arAgeing.buckets["0_30"], fiMajorToMinor(5));
    assert.equal(snap.grossMargin.grossMarginMinor, fiMajorToMinor(6));
    const ar = snap.issues.find((i) => i.ruleId === "BP.FIN.AR_GROWTH");
    assert.ok(ar);
    assert.equal(ar!.requiresApproval, true);
    assert.equal(ar!.autoExecute, false);
  });

  it("ignores other-currency rows in the filtered snapshot currency", () => {
    const snap = buildClinicFiSnapshot({
      orgRef: "org_demo",
      currency: "EGP",
      asOf: new Date("2026-12-08T00:00:00Z"),
      currentPeriodInvoices: [
        { currency: "EGP", totalMajor: 20, issueDate: new Date("2026-12-01") },
        { currency: "SAR", totalMajor: 999, issueDate: new Date("2026-12-01") },
      ],
      priorPeriodInvoices: [],
      currentPeriodPayments: [],
      openBalances: [],
    });
    assert.equal(snap.bookedVersusCash.bookedRevenueMinor, fiMajorToMinor(20));
  });
});
