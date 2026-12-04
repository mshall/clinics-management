/** CM05 pure rules: deterministic content and digest, chained versions, tamper detection, field-level diff. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildNoteContent, diffNotes, digestNote, noteIntegrityOk, NOTE_PROVENANCE, type NoteSource } from "./note-snapshot";

const src = (over: Partial<NoteSource> = {}): NoteSource => ({
  id: "enc1", visitType: "CONSULTATION", chiefComplaint: "Cough", subjective: "Three days of cough", objective: "Chest clear", assessment: "Viral URTI", plan: "Fluids",
  vitalsJson: { rr: 16 }, heartRate: 80, spo2: 98, bpSystolic: 120, bpDiastolic: 80, temperature: { toString: () => "37.2" }, weightKg: null, heightCm: null,
  clinicalTemplateId: "tpl1", specialtyFormResponses: { smoker: "no" }, followUpWeeks: 2, followUpNote: null, noMedications: true,
  diagnoses: [
    { icd10Code: "J06.9", descriptionEn: "URTI", descriptionAr: null, isPrimary: true, createdAt: new Date("2027-01-01T10:00:00Z") },
    { icd10Code: "R05", descriptionEn: "Cough", descriptionAr: null, isPrimary: false, createdAt: new Date("2027-01-01T09:00:00Z") },
  ],
  ...over,
});
const meta = (version: number, previousDigest: string | null) => ({ version, previousDigest, provenance: NOTE_PROVENANCE.SIGNED, signedAt: new Date("2027-01-01T12:00:00Z"), signedBy: { userId: "u1", displayName: "Dr A" } });

describe("CM05 signed note snapshot", () => {
  it("the same note always gives the same canonical text and SHA-256; diagnoses are ordered by entry", () => {
    const a = digestNote(buildNoteContent(src(), meta(1, null)));
    const b = digestNote(buildNoteContent(src({ diagnoses: [...src().diagnoses].reverse() }), meta(1, null)));
    assert.equal(a.canonical, b.canonical);
    assert.equal(a.digest, b.digest);
    assert.match(a.digest, /^[0-9a-f]{64}$/);
    assert.deepEqual(JSON.parse(a.canonical).diagnoses.map((d: { icd10Code: string }) => d.icd10Code), ["R05", "J06.9"]);
    assert.equal(JSON.parse(a.canonical).vitals.temperature, "37.2", "decimals are frozen as text");
  });
  it("a changed character changes the digest and a tampered row fails the integrity check", () => {
    const a = digestNote(buildNoteContent(src(), meta(1, null)));
    const b = digestNote(buildNoteContent(src({ plan: "Fluids." }), meta(1, null)));
    assert.notEqual(a.digest, b.digest);
    assert.ok(noteIntegrityOk({ canonicalJson: a.canonical, digestSha256: a.digest }));
    assert.ok(!noteIntegrityOk({ canonicalJson: a.canonical.replace("Fluids", "Rest"), digestSha256: a.digest }));
  });
  it("the diff lists only changed fields (text, vitals, diagnoses, template answers), never the version metadata", () => {
    const v1 = buildNoteContent(src(), meta(1, null));
    const v2 = buildNoteContent(src({ assessment: "Bronchitis", heartRate: 92, specialtyFormResponses: { smoker: "yes" }, diagnoses: [{ icd10Code: "J20.9", descriptionEn: "Acute bronchitis", descriptionAr: null, isPrimary: true, createdAt: new Date() }] }), { ...meta(2, "x"), provenance: NOTE_PROVENANCE.RESIGNED });
    const d = diffNotes(v1, v2);
    assert.deepEqual(d.map((c) => c.field), ["diagnoses", "note.assessment", "template.answers.smoker", "vitals.heartRate"]);
    assert.deepEqual(d.find((c) => c.field === "note.assessment"), { field: "note.assessment", before: "Viral URTI", after: "Bronchitis" });
    assert.equal(d.find((c) => c.field === "diagnoses")!.after, "J20.9 Acute bronchitis (primary)");
    assert.deepEqual(diffNotes(v1, buildNoteContent(src(), meta(2, "y"))), [], "a re-sign with no change shows no difference");
    assert.ok(diffNotes(null, v1).some((c) => c.field === "note.plan" && c.before === null && c.after === "Fluids"), "the first version reads as all new");
  });
});
