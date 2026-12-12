// WP3 pure tests: severity scale, UNKNOWN is never clear, override rules, class default-deny. SYNTHETIC. FIXTURE_TESTED.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyProduct, mapSeverity, overrideDenial, safetyV2Enabled, toAlertEventDraft } from "./clinical-alert-model";
import { planReconciliation } from "./drug-catalogue-reconciliation.service";

describe("WP3 clinical alert model", () => {
  it("maps legacy severities onto the five levels; unavailable data is at least MODERATE", () => {
    assert.deepEqual((["info", "minor", "moderate", "major", "contraindicated"] as const).map(mapSeverity), ["INFORMATIONAL", "LOW", "MODERATE", "HIGH", "CRITICAL"]);
    const d = toAlertEventDraft({ kind: "unavailable", severity: "info", messageEn: "", messageAr: "", requiresOverride: false, itemIndex: 0 }, [{ drugName: "X" }]);
    assert.equal(d.alertType, "DATA_UNAVAILABLE");
    assert.equal(d.severity, "MODERATE");
    assert.equal(d.ruleSetReviewStatus, "UNREVIEWED");
  });
  it("hard stops and regulatory stops cannot be overridden; non-prescribers cannot; short justification cannot", () => {
    const long = "benefit outweighs the risk, monitored";
    assert.match(overrideDenial({ mode: "HARD_STOP", origin: "CLINICAL" }, "PHYSICIAN", long)!, /hard stop/);
    assert.match(overrideDenial({ mode: "SOFT_ALERT", origin: "REGULATORY" }, "SUPER_ADMIN", long)!, /regulatory/);
    assert.match(overrideDenial({ mode: "SOFT_ALERT", origin: "CLINICAL" }, "NURSE", long)!, /prescriber/);
    assert.match(overrideDenial({ mode: "SOFT_ALERT", origin: "CLINICAL" }, "PHYSICIAN", "ok")!, /justification/);
    assert.equal(overrideDenial({ mode: "SOFT_ALERT", origin: "CLINICAL" }, "PHYSICIAN", long), null);
  });
  it("scenario 24: controlled or unknown class is never ordinary; schedule text wins over a class label", () => {
    assert.deepEqual(classifyProduct({ controlledSchedule: "II", medicationClass: "ORDINARY" }), { cls: "CONTROLLED", ordinary: false, known: true });
    assert.equal(classifyProduct({}).ordinary, false);
    assert.equal(classifyProduct({}).known, false);
    assert.equal(classifyProduct({ medicationClass: "NARCOTIC" }).ordinary, false);
    assert.equal(classifyProduct({ medicationClass: "prescription_only", controlledSchedule: "none" }).ordinary, true);
  });
  it("flag is off unless exactly 'true'", () => {
    assert.equal(safetyV2Enabled({}), false);
    assert.equal(safetyV2Enabled({ CLINICAL_SAFETY_V2_ENABLED: "1" }), false);
    assert.equal(safetyV2Enabled({ CLINICAL_SAFETY_V2_ENABLED: "true" }), true);
  });
  it("reconciliation plan reports unmatched records and never invents products", () => {
    const plan = planReconciliation(
      [{ registrationNo: "R1", status: "RECALLED", reason: "batch" }, { registrationNo: "R2", status: "WITHDRAWN" }, { registrationNo: "R3", status: "ACTIVE" }, { registrationNo: "ZZ", status: "RECALLED" }],
      new Set(["R1", "R2", "R3"]),
    );
    assert.deepEqual([plan.recall.length, plan.withdraw.length, plan.reinstate.length, plan.unmatched], [1, 1, 1, ["ZZ"]]);
  });
});
