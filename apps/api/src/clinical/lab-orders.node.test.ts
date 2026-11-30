import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_LAB_ORDER_VALIDITY_DAYS, buildLabSnapshotContent, digestOfLabContent, inferSupersedeReason, labOrderValidUntil, labOrderValidityDays, labOrderVersionId, labSnapshotIntegrityOk, overlappingTests, sameTest, testKeys,
  type LabSnapshotSource, type LabSnapshotTest,
} from "./lab-order-snapshot";
import { blockedTests, rowMatches, type PolicyRow } from "./lab-policy";
import { buildTrend, normMethod, normUnit, unitFamily, analyteKeyOf, type TrendValue } from "./lab-trend";

const T = (nameEn: string, o: Partial<LabSnapshotTest> = {}): LabSnapshotTest => ({ nameEn, unmapped: !o.loincNum && !o.labTestCode, ...o });
const src = (tests: LabSnapshotTest[]): LabSnapshotSource => ({
  orderId: "ord1", issuedAt: new Date("2026-11-30T10:00:00Z"), validUntil: new Date("2026-12-30T10:00:00Z"), priority: "ROUTINE", collectionType: "EITHER", clinicalInfo: null, preferredLab: null,
  clinic: { id: "c1", nameEn: "Clinic", nameAr: "عيادة" }, patient: { ref: "p1", name: "Synthetic Patient" },
  prescriber: { userId: "u1", displayName: "Dr A", licenceNo: "L-1", licenceVerified: true, profession: "PHYSICIAN", specialty: null }, tests,
});

describe("lab order snapshot", () => {
  it("canonical digest is deterministic regardless of key order and changes with any content change", () => {
    const a = digestOfLabContent(buildLabSnapshotContent(src([T("Glucose", { loincNum: "2345-7" })]), 1, null));
    const b = digestOfLabContent(buildLabSnapshotContent(src([T("Glucose", { loincNum: "2345-7" })]), 1, null));
    assert.equal(a.digest, b.digest);
    assert.match(a.digest, /^[a-f0-9]{64}$/);
    const c = digestOfLabContent(buildLabSnapshotContent(src([T("Glucose", { loincNum: "2345-7" }), T("HbA1c")]), 1, null));
    assert.notEqual(a.digest, c.digest);
    const v2 = digestOfLabContent(buildLabSnapshotContent(src([T("Glucose", { loincNum: "2345-7" })]), 2, a.digest));
    assert.notEqual(a.digest, v2.digest);
  });
  it("integrity check fails when the canonical text is altered", () => {
    const { canonical, digest } = digestOfLabContent(buildLabSnapshotContent(src([T("Glucose")]), 1, null));
    assert.equal(labSnapshotIntegrityOk({ canonicalJson: canonical, digestSha256: digest }), true);
    assert.equal(labSnapshotIntegrityOk({ canonicalJson: canonical.replace("Glucose", "Glucoze"), digestSha256: digest }), false);
  });
  it("trust level is PLATFORM_ATTESTED, never a legal signature", () => {
    assert.equal(buildLabSnapshotContent(src([T("x1")]), 1, null).trustLevel, "PLATFORM_ATTESTED");
  });
  it("validity: fail-safe 30 day default, bad settings fall back, STAT and URGENT are capped, never open-ended", () => {
    assert.equal(labOrderValidityDays(undefined, "ROUTINE"), DEFAULT_LAB_ORDER_VALIDITY_DAYS);
    assert.equal(labOrderValidityDays({ labOrderValidityDays: 90 }, "ROUTINE"), 90);
    for (const bad of [0, -3, 9999, "abc", null, NaN]) assert.equal(labOrderValidityDays({ labOrderValidityDays: bad }, "ROUTINE"), 30);
    assert.equal(labOrderValidityDays({ labOrderValidityDays: 90 }, "URGENT"), 7);
    assert.equal(labOrderValidityDays({ labOrderValidityDays: 90 }, "STAT"), 2);
    const at = new Date("2026-11-30T00:00:00Z");
    assert.equal(labOrderValidUntil(at, undefined, "ROUTINE").toISOString(), "2026-12-30T00:00:00.000Z");
  });
  it("version ids follow the PrescriptionIssued convention", () => {
    assert.equal(labOrderVersionId("o1", 1), "o1");
    assert.equal(labOrderVersionId("o1", 3), "o1:v3");
  });
  it("overlap by LOINC, lab code, catalogue code or normalised name", () => {
    assert.equal(sameTest({ nameEn: "Glucose", loincNum: "2345-7" }, { nameEn: "Blood sugar", loincNum: "2345-7" }), true);
    assert.equal(sameTest({ nameEn: "Glucose (fasting)" }, { nameEn: "glucose  FASTING" }), true);
    assert.equal(sameTest({ nameEn: "Glucose" }, { nameEn: "Urea" }), false);
    assert.equal(sameTest({ nameEn: "A", code: "X1" }, { nameEn: "B", code: "x1" }), true);
    assert.equal(overlappingTests([{ nameEn: "Urea" }, { nameEn: "CBC" }], [{ nameEn: "cbc" }]).length, 1);
    assert.ok(testKeys({ nameEn: "CBC", loincNum: "58410-2" }).includes("loinc:58410-2"));
  });
  it("supersede reason is inferred: only added, only removed, otherwise amended", () => {
    const a = [T("Urea"), T("CBC")];
    assert.equal(inferSupersedeReason(a, [...a, T("TSH")]), "TESTS_ADDED");
    assert.equal(inferSupersedeReason(a, [T("Urea")]), "TESTS_REMOVED");
    assert.equal(inferSupersedeReason(a, [T("Urea"), T("TSH")]), "AMENDED");
    assert.equal(inferSupersedeReason(a, a), "AMENDED");
  });
});

const rows: PolicyRow[] = [
  { tenantId: null, matchKind: "NAME", matchValue: "hiv", classification: "RESTRICTED", effect: "BLOCK", reason: "r", active: true },
  { tenantId: null, matchKind: "NAME", matchValue: "drug screen", classification: "CONTROLLED", effect: "BLOCK", reason: "r", active: true },
  { tenantId: null, matchKind: "LOINC", matchValue: "7-1", classification: "CONTROLLED", effect: "BLOCK", reason: "r", active: true },
];
describe("lab test policy (fail-safe)", () => {
  it("blocks by whole-word name (EN and AR), LOINC and code; does not block lookalikes", () => {
    assert.equal(blockedTests("t1", [{ nameEn: "HIV 1/2 Ag/Ab" }, { nameEn: "Urine drug screen" }, { nameEn: "Glucose", loincNum: "7-1" }, { nameEn: "Glucose" }], rows).length, 3);
    assert.equal(blockedTests("t1", [{ nameEn: "Chivalry panel" }], rows).length, 0);
    assert.equal(rowMatches({ ...rows[0]!, matchValue: "فيروس" }, { nameEn: "x", nameAr: "فحص فيروس نقص" }), true);
  });
  it("only the organisation's own ALLOW row authorises; another organisation's ALLOW and inactive rows do not", () => {
    const allowOther: PolicyRow = { tenantId: "t2", matchKind: "NAME", matchValue: "hiv", classification: "RESTRICTED", effect: "ALLOW", reason: "ok", active: true };
    const allowMine: PolicyRow = { ...allowOther, tenantId: "t1" };
    assert.equal(blockedTests("t1", [{ nameEn: "HIV test" }], [...rows, allowOther]).length, 1);
    assert.equal(blockedTests("t1", [{ nameEn: "HIV test" }], [...rows, allowMine]).length, 0);
    assert.equal(blockedTests("t1", [{ nameEn: "HIV test" }], [...rows, { ...allowMine, active: false }]).length, 1);
    assert.equal(blockedTests("t1", [{ nameEn: "HIV test" }], []).length, 0, "no rows loaded means nothing to match: the service always loads the platform defaults");
  });
});

const V = (o: Partial<TrendValue> & { valueNum: number | null; t: string }): TrendValue => ({ analyteKey: "loinc:2345-7", analyteName: "Glucose", unit: "mg/dL", method: "Hexokinase", collectedAt: new Date(o.t), releasedAt: null, ...o });
describe("trend compares like with like", () => {
  it("same unit and method form one ascending series", () => {
    const r = buildTrend([V({ valueNum: 100, t: "2026-03-01" }), V({ valueNum: 90, t: "2026-01-01" }), V({ valueNum: 95, t: "2026-02-01" })]);
    assert.equal(r.series.length, 1);
    assert.deepEqual(r.series[0]!.points.map((p) => p.valueNum), [90, 95, 100]);
    assert.equal(r.notComparable, false);
  });
  it("a different unit (even in the same family) or method never merges and is flagged", () => {
    const r = buildTrend([V({ valueNum: 100, t: "2026-01-01" }), V({ valueNum: 1.0, unit: "g/L", t: "2026-02-01" }), V({ valueNum: 98, method: "Glucose oxidase", t: "2026-03-01" })]);
    assert.equal(r.series.length, 3);
    assert.equal(r.notComparable, true);
    assert.equal(r.notice, "MIXED_UNIT_OR_METHOD");
    assert.equal(r.series[0]!.unitFamily, "mass_concentration");
  });
  it("withdrawn and non-numeric values are excluded; unit spelling is normalised, missing method is its own bucket", () => {
    const r = buildTrend([V({ valueNum: 100, t: "2026-01-01", withdrawn: true }), V({ valueNum: null, valueText: "Positive", t: "2026-01-02" }), V({ valueNum: 5, unit: "mg / dL", t: "2026-01-03" }), V({ valueNum: 6, unit: "MG/DL", t: "2026-01-04" }), V({ valueNum: 7, method: null, t: "2026-01-05" })]);
    assert.equal(r.series.length, 2);
    assert.equal(r.series[0]!.points.length, 2);
    assert.equal(normMethod(null), "unspecified");
    assert.equal(normUnit("µmol/L"), "umol/l");
    assert.equal(unitFamily("mmol/L"), "molar_concentration");
  });
  it("analyte key prefers LOINC, then code, then normalised name", () => {
    assert.equal(analyteKeyOf({ loincNum: "2345-7", analyteName: "x" }), "loinc:2345-7");
    assert.equal(analyteKeyOf({ testCode: "GLU", analyteName: "x" }), "code:glu");
    assert.equal(analyteKeyOf({ analyteName: "Glucose,  Fasting" }), "name:glucose fasting");
  });
});
