import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { suggestReplacement, type ClinicStaff, type ClinicVisitNeed } from "./replacement-suggest";

const need: ClinicVisitNeed = { visitId: "v1", orgRef: "org", day: "2026-12-14", startMin: 480, endMin: 540, requiredQualification: "wound_care", requiredCredentialKinds: ["PROFESSIONAL_LICENCE"], absentStaffId: "gone", usualStaffId: "usual" };
const staff = (id: string, over: Partial<ClinicStaff> = {}): ClinicStaff => ({
  id, orgRef: "org", qualifications: ["wound_care"], maxWeeklyMinutes: 2400, availability: [{ day: "2026-12-14", fromMin: 420, toMin: 1020 }],
  credentials: [{ id: `c-${id}`, kind: "PROFESSIONAL_LICENCE", status: "VERIFIED", number: "N1", expiresOn: "2027-06-01" }], ...over,
});

describe("V5 Nurse replacement adapter over the shared workforcePlan engine", () => {
  it("never offers the absent person and never auto-assigns", () => {
    const r = suggestReplacement(need, [staff("gone"), staff("a")]);
    assert.deepEqual(r.candidates.map((c) => c.staffId), ["a"]);
    assert.equal(r.autoAssign, false);
  });

  it("an expired or missing credential is excluded, never ranked", () => {
    const r = suggestReplacement(need, [
      staff("old", { credentials: [{ id: "c", kind: "PROFESSIONAL_LICENCE", status: "VERIFIED", number: "N", expiresOn: "2026-12-01" }] }),
      staff("none", { credentials: [] }),
      staff("ok"),
    ]);
    assert.deepEqual(r.candidates.map((c) => c.staffId), ["ok"]);
    assert.equal(r.excluded.length, 2);
  });

  it("an overlapping booking and a gender restriction exclude before the engine runs", () => {
    const r = suggestReplacement({ ...need, requiredGender: "F" }, [
      staff("busy", { gender: "F", busy: [{ day: "2026-12-14", startMin: 500, endMin: 600 }] }),
      staff("male", { gender: "M" }),
      staff("unknown", { gender: null }),
      staff("fine", { gender: "F", busy: [{ day: "2026-12-14", startMin: 420, endMin: 480 }] }),
    ]);
    assert.deepEqual(r.candidates.map((c) => c.staffId), ["fine"]);
    assert.deepEqual(r.excluded.map((e) => e.staffId).sort(), ["busy", "male", "unknown"]);
  });

  it("prefers the usual clinician and reports escalation when nobody is safe", () => {
    const r = suggestReplacement(need, [staff("other"), staff("usual")]);
    assert.equal(r.candidates[0].staffId, "usual");
    const none = suggestReplacement(need, [staff("x", { qualifications: [] })]);
    assert.equal(none.escalate, true);
    assert.equal(none.status, "NO_SAFE_CANDIDATE");
  });
});
