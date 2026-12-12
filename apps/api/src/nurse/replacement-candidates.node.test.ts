import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eligibilityCodes, rankReplacementCandidates, type ReplacementCandidate, type ReplacementVisit } from "./replacement-candidates";

const d = (s: string) => new Date(s);
const visit: ReplacementVisit = {
  visitId: "v1",
  startsAt: d("2026-12-14T08:00:00Z"),
  endsAt: d("2026-12-14T09:00:00Z"),
  requiredSkills: ["wound_care"],
  excludedClinicianId: "gone",
  preferredClinicianId: "usual",
};
const ok = (id: string, over: Partial<ReplacementCandidate> = {}): ReplacementCandidate => ({
  clinicianId: id, licenceValidUntil: d("2027-06-01T00:00:00Z"), skills: ["wound_care"], busy: [], active: true, ...over,
});

describe("V5 Nurse replacement candidates (§90, §92)", () => {
  it("never offers back the clinician who left", () => {
    const r = rankReplacementCandidates(visit, [ok("gone")]);
    assert.deepEqual(r.rejected[0].codes, ["EXCLUDED"]);
    assert.equal(r.uncovered, true);
  });

  it("an unqualified clinician is rejected whatever the travel saving", () => {
    const r = rankReplacementCandidates({ ...visit, travelMinutesByClinician: { near: 1, far: 40 } }, [ok("near", { skills: [] }), ok("far")]);
    assert.deepEqual(r.ranked.map((x) => x.clinicianId), ["far"]);
    assert.deepEqual(r.rejected.find((x) => x.clinicianId === "near")?.codes, ["MISSING_SKILL"]);
  });

  it("a missing licence record is not treated as eligible", () => {
    assert.deepEqual(eligibilityCodes(visit, ok("a", { licenceValidUntil: null })), ["LICENCE_UNKNOWN"]);
  });

  it("the licence must cover the whole visit, not only its start", () => {
    assert.deepEqual(eligibilityCodes(visit, ok("a", { licenceValidUntil: d("2026-12-14T08:30:00Z") })), ["LICENCE_EXPIRED"]);
    assert.deepEqual(eligibilityCodes(visit, ok("a", { licenceValidUntil: d("2026-12-14T09:00:00Z") })), []);
  });

  it("time conflicts use half-open intervals: back-to-back is allowed, overlap is not", () => {
    assert.deepEqual(eligibilityCodes(visit, ok("a", { busy: [{ start: d("2026-12-14T07:00:00Z"), end: d("2026-12-14T08:00:00Z") }] })), []);
    assert.deepEqual(eligibilityCodes(visit, ok("a", { busy: [{ start: d("2026-12-14T08:59:00Z"), end: d("2026-12-14T10:00:00Z") }] })), ["TIME_CONFLICT"]);
  });

  it("enforces the working-hours ceiling and the gender restriction", () => {
    assert.deepEqual(eligibilityCodes(visit, ok("a", { minutesWorkedInWindow: 2400, maxMinutesInWindow: 2430 })), ["WORKING_HOURS_EXCEEDED"]);
    assert.deepEqual(eligibilityCodes({ ...visit, requiredGender: "F" }, ok("a", { gender: "M" })), ["GENDER_RESTRICTED"]);
    assert.deepEqual(eligibilityCodes({ ...visit, requiredGender: "F" }, ok("a", { gender: null })), ["GENDER_RESTRICTED"]);
  });

  it("orders eligible candidates: usual clinician, then familiarity, then travel; ties are deterministic", () => {
    const r = rankReplacementCandidates({ ...visit, travelMinutesByClinician: { usual: 30, known: 25, near: 2, b: 10, a: 10 } }, [
      ok("near"), ok("known", { visitedPatientBefore: true }), ok("usual"), ok("b"), ok("a"),
    ]);
    assert.deepEqual(r.ranked.map((x) => x.clinicianId), ["usual", "known", "near", "a", "b"]);
    assert.equal(r.uncovered, false);
  });

  it("reports unknown travel instead of inventing it, and flags an uncovered visit when nobody is eligible", () => {
    const r = rankReplacementCandidates(visit, [ok("x")]);
    assert.equal(r.ranked[0].travelMinutes, "unknown");
    const none = rankReplacementCandidates(visit, [ok("y", { active: false })]);
    assert.equal(none.uncovered, true);
    assert.deepEqual(none.rejected[0].codes, ["INACTIVE"]);
  });
});
