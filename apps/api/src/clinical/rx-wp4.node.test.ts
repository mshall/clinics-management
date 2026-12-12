import assert from "node:assert/strict";
import { test } from "node:test";
import { prescriptionPdfSections, type PrintedRx } from "./rx-print";
import { renderRxDocument } from "./rx-document";
import { clinicVerdicts, overallVerdict, verdictModelEnabled } from "./rx-verdicts";

const printed: PrintedRx = {
  encounterId: "enc_1", clinicNameEn: "Test Clinic", clinicNameAr: "عيادة تجريبية", doctorName: "Dr Test", patientName: "Test Patient", signedAt: "2026-12-01T10:00:00.000Z",
  items: [{ brand: "Amoxil", ingredients: ["Amoxicillin"], strength: "500 mg", dosage: "1 capsule", frequency: "3x daily", duration: "7 days", instructions: "After food", instructionsAr: "بعد الأكل" }],
  verifyUrl: "https://example.test/rx/kxrx2.token", version: 1, digestShort: "abcdef123456",
};

test("document render is deterministic and hash covers the QR token", () => {
  const a = renderRxDocument(printed), b = renderRxDocument(printed);
  assert.equal(a.documentSha256, b.documentSha256);
  assert.ok(a.pdf.subarray(0, 5).toString() === "%PDF-");
  assert.notEqual(renderRxDocument({ ...printed, verifyUrl: "https://example.test/rx/other" }).documentSha256, a.documentSha256);
  assert.match(a.documentSha256, /^[0-9a-f]{64}$/);
});
test("document needs the QR token, is Arabic RTL then English LTR, and makes no approval claim", () => {
  assert.throws(() => renderRxDocument({ ...printed, verifyUrl: null }), /RX_DOCUMENT_NEEDS_QR/);
  const s = prescriptionPdfSections(printed);
  assert.deepEqual(s.map((x) => x.direction), ["rtl", "ltr"]);
  const text = JSON.stringify(s);
  assert.doesNotMatch(text, /ministry|وزارة|government|approved by|معتمد من|legally/i);
});
test("clinic verdicts: overall is never GREEN while any is UNKNOWN", () => {
  const v = clinicVerdicts({ lifecycle: "ACTIVE", integrityOk: true, legacy: false });
  assert.equal(v.authenticity, "GREEN"); assert.equal(v.cryptographicIntegrity, "GREEN"); assert.equal(v.certificateValidityAtSigning, "UNKNOWN");
  assert.equal(overallVerdict(v), "UNKNOWN");
  assert.equal(overallVerdict({ ...v, certificateValidityAtSigning: "GREEN", timestampEvidence: "GREEN", dispensingEligibility: "GREEN", regulatoryEligibility: "GREEN", remainingQuantity: "GREEN" }), "GREEN");
});
test("clinic verdicts: revoked, expired, superseded and altered are RED; legacy integrity is UNKNOWN", () => {
  for (const l of ["REVOKED", "EXPIRED", "SUPERSEDED"] as const) assert.equal(overallVerdict(clinicVerdicts({ lifecycle: l, integrityOk: true, legacy: false })), "RED");
  assert.equal(overallVerdict(clinicVerdicts({ lifecycle: "ACTIVE", integrityOk: false, legacy: false })), "RED");
  assert.equal(clinicVerdicts({ lifecycle: "ACTIVE", integrityOk: true, legacy: true }).cryptographicIntegrity, "UNKNOWN");
});
test("verdict model is OFF unless ERX_VERDICT_MODEL=true", () => {
  assert.equal(verdictModelEnabled({}), false); assert.equal(verdictModelEnabled({ ERX_VERDICT_MODEL: "true" }), true); assert.equal(verdictModelEnabled({ ERX_VERDICT_MODEL: "1" }), false);
});
