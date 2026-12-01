import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildLabSnapshotContent, digestOfLabContent, type LabSnapshotSource, type LabSnapshotTest } from "./lab-order-snapshot";
import { LAB_PDF_ATTESTATION_AR, LAB_PDF_ATTESTATION_EN, digestLines, labOrderPdfSections, labPdfToken } from "./lab-order-pdf";
import { TELEHEALTH_ORDER_WINDOW_HOURS, assessTelehealthVisit, type TelehealthVisitFacts } from "./lab-telehealth";
import {
  CLAIM_CODE_MAX_ACTIVE_PER_PATIENT, EXTERNAL_MAX_DOCUMENT_BYTES, decodeUpload, externalContentDigest, hashClaimCode, newClaimCode, normaliseClaimCode, parseDoctorIntake, parseExternalTests, parseIntakePartners, sniffDocument,
} from "./lab-external-intake";
import { normalisePolicyValue } from "./lab-policy-admin.service";
import { buildBilingualPdf, type PdfRow } from "../billing-platform/bilingual-pdf";

const T = (nameEn: string, o: Partial<LabSnapshotTest> = {}): LabSnapshotTest => ({ nameEn, unmapped: !o.loincNum && !o.labTestCode, ...o });
const src = (tests: LabSnapshotTest[], extra: Partial<LabSnapshotSource> = {}): LabSnapshotSource => ({
  orderId: "ord1", issuedAt: new Date("2026-11-30T10:00:00Z"), validUntil: new Date("2026-12-30T10:00:00Z"), priority: "ROUTINE", collectionType: "EITHER", clinicalInfo: null, preferredLab: null,
  clinic: { id: "c1", nameEn: "Clinic", nameAr: "عيادة" }, patient: { ref: "p1", name: "Synthetic Patient" },
  prescriber: { userId: "u1", displayName: "Dr A", licenceNo: "L-1", licenceVerified: true, profession: "PHYSICIAN", specialty: null }, tests, ...extra,
});
const NOW = new Date("2026-11-30T12:00:00Z");
const facts = (o: Partial<TelehealthVisitFacts> = {}): TelehealthVisitFacts => ({ sessionStatus: "ACTIVE", attendedAt: null, endedAt: null, clinicianUserId: "doc1", ...o });
const hours = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe("telemedicine lab orders: visit rule (fail-closed)", () => {
  it("the doctor of a live visit may order; another doctor may not; a supervisor may", () => {
    assert.deepEqual(assessTelehealthVisit(facts(), "doc1", false, NOW), { ok: true });
    const other = assessTelehealthVisit(facts(), "doc2", false, NOW);
    assert.equal(other.ok, false);
    assert.equal(!other.ok && other.code, "LAB_TELEHEALTH_NOT_VISIT_DOCTOR");
    assert.deepEqual(assessTelehealthVisit(facts(), "sup", true, NOW), { ok: true });
  });
  it("after the visit: only if both sides attended and only inside the window", () => {
    assert.equal(assessTelehealthVisit(facts({ sessionStatus: "ENDED", attendedAt: hours(2), endedAt: hours(1) }), "doc1", false, NOW).ok, true);
    assert.equal(assessTelehealthVisit(facts({ sessionStatus: "ENDED", attendedAt: hours(80), endedAt: hours(TELEHEALTH_ORDER_WINDOW_HOURS) }), "doc1", false, NOW).ok, true, "exactly at the window edge is still allowed");
    const late = assessTelehealthVisit(facts({ sessionStatus: "ENDED", attendedAt: hours(80), endedAt: hours(TELEHEALTH_ORDER_WINDOW_HOURS + 1) }), "doc1", false, NOW);
    assert.equal(!late.ok && late.code, "LAB_TELEHEALTH_VISIT_NOT_HELD");
    assert.equal(assessTelehealthVisit(facts({ sessionStatus: "ENDED", attendedAt: null, endedAt: hours(1) }), "doc1", false, NOW).ok, false, "ended without attendance is not a held visit");
    assert.equal(assessTelehealthVisit(facts({ sessionStatus: "ENDED", attendedAt: hours(2), endedAt: null }), "doc1", false, NOW).ok, false);
    assert.equal(assessTelehealthVisit(facts({ sessionStatus: "ENDED", attendedAt: hours(2), endedAt: new Date(NOW.getTime() + 60_000) }), "doc1", false, NOW).ok, false, "an end in the future is nonsense, refused");
  });
  it("a visit that never took place cannot order, even for its own doctor or a supervisor", () => {
    for (const st of ["SCHEDULED", "WAITING", "CANCELLED", "MISSED"] as const) {
      assert.equal(assessTelehealthVisit(facts({ sessionStatus: st, attendedAt: hours(1), endedAt: hours(1) }), "doc1", false, NOW).ok, false, st);
      assert.equal(assessTelehealthVisit(facts({ sessionStatus: st }), "sup", true, NOW).ok, false, `${st} supervisor`);
    }
  });
});

describe("telemedicine and external provenance inside the immutable snapshot", () => {
  it("an in-person order has no visit key (its digest is exactly what it was before this change); a telemedicine one carries it and hashes differently", () => {
    const inPerson = buildLabSnapshotContent(src([T("Glucose")]), 1, null);
    assert.equal("visit" in inPerson, false);
    assert.equal("derivedFrom" in inPerson, false);
    const tele = buildLabSnapshotContent(src([T("Glucose")], { visit: { type: "TELEMEDICINE", sessionId: "s1", appointmentId: "a1" } }), 1, null);
    assert.deepEqual(tele.visit, { type: "TELEMEDICINE", sessionId: "s1", appointmentId: "a1" });
    assert.notEqual(digestOfLabContent(inPerson).digest, digestOfLabContent(tele).digest);
    assert.equal(digestOfLabContent(tele).digest, digestOfLabContent(buildLabSnapshotContent(src([T("Glucose")], { visit: { type: "TELEMEDICINE", sessionId: "s1", appointmentId: "a1" } }), 1, null)).digest);
  });
  it("an order re-issued from an outside order records that it is UNVERIFIED and where it came from", () => {
    const c = buildLabSnapshotContent(src([T("Glucose")], { derivedFrom: { externalOrderId: "e1", source: "EXTERNAL_DOCTOR", contentSha256: "a".repeat(64), claimedDoctorName: "Dr Outside", verification: "UNVERIFIED" } }), 1, null);
    assert.equal(c.derivedFrom?.verification, "UNVERIFIED");
    assert.ok(JSON.stringify(c).includes("Dr Outside"));
  });
});

describe("order PDF", () => {
  const content = buildLabSnapshotContent(src([T("Glucose fasting", { loincNum: "2345-7", fasting: true }), T("خمول الغدة", { nameAr: "هرمون الغدة" })], { clinicalInfo: "Thirst" }), 2, "b".repeat(64));
  const { digest } = digestOfLabContent(content);
  const printed = { content, version: 2, digestSha256: digest, prescriberVerification: "VERIFIED" as string | null, verifyUrl: "https://app.example/lab-order/TOKEN12345678901234567890" };
  const texts = (rows: PdfRow[]) => rows.flatMap((r) => (r.kind === "text" ? [r.text] : r.kind === "pair" ? [r.label, r.value] : []));
  it("prints the full 64-character digest (two lines that rejoin to the stored hash), the version, the tests and a QR to the check page", () => {
    const [ar, en] = labOrderPdfSections(printed);
    assert.equal(ar!.direction, "rtl");
    assert.equal(en!.direction, "ltr");
    const [d1, d2] = digestLines(digest);
    assert.equal(d1 + d2, digest);
    assert.equal(digest.length, 64);
    for (const sec of [ar!, en!]) {
      const t = texts(sec.rows);
      assert.ok(t.includes(d1) && t.includes(d2), "both digest lines are printed");
      assert.ok(t.some((x) => x.includes("Glucose fasting") || x.includes("2345-7")), "tests are printed");
      assert.equal(sec.rows.filter((r) => r.kind === "qr").length, 1);
      assert.equal((sec.rows.find((r) => r.kind === "qr") as { text: string }).text, printed.verifyUrl);
    }
    assert.ok(texts(en!.rows).includes("Dr A") && texts(en!.rows).includes("Thirst"));
    assert.ok(texts(ar!.rows).some((x) => x.includes("هرمون الغدة")), "the Arabic page prints the Arabic test name");
  });
  it("the attestation wording is never a claim of a legal or electronic signature", () => {
    const all = labOrderPdfSections(printed).flatMap((s) => texts(s.rows)).join("\n");
    assert.ok(all.includes(LAB_PDF_ATTESTATION_EN) && all.includes(LAB_PDF_ATTESTATION_AR));
    assert.match(LAB_PDF_ATTESTATION_EN, /not a legal signature/i);
    for (const forbidden of [/digitally signed/i, /e-?signature/i, /electronically signed/i, /signed by/i, /legally (binding|valid)/i, /qualified signature/i, /توقيع إلكتروني/, /موقّع رقميًا/]) assert.doesNotMatch(all, forbidden);
  });
  it("warns when the doctor was not verified at issue and when the order derives from an unverified outside order; says it was placed from a video visit", () => {
    const base = labOrderPdfSections(printed).flatMap((s) => texts(s.rows)).join("\n");
    assert.doesNotMatch(base, /not verified|UNVERIFIED|video visit/i);
    const warn = labOrderPdfSections({ ...printed, prescriberVerification: "VERIFIED:PROFESSION_MISMATCH" }).flatMap((s) => texts(s.rows)).join("\n");
    assert.match(warn, /doctor was not verified/);
    const ext = buildLabSnapshotContent(src([T("Glucose")], { derivedFrom: { externalOrderId: "e1", source: "PATIENT_UPLOAD", contentSha256: "c".repeat(64), claimedDoctorName: null, verification: "UNVERIFIED" }, visit: { type: "TELEMEDICINE", sessionId: "s", appointmentId: "a" } }), 1, null);
    const t = labOrderPdfSections({ ...printed, content: ext }).flatMap((s) => texts(s.rows)).join("\n");
    assert.match(t, /UNVERIFIED outside order/);
    assert.match(t, /video visit/);
  });
  it("renders a real PDF document in both languages", () => {
    const pdf = buildBilingualPdf(labOrderPdfSections(printed));
    assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
    assert.ok(pdf.length > 2000);
    assert.equal(pdf.subarray(-6).toString("latin1").trim().endsWith("%%EOF"), true);
  });
  it("the QR token is deterministic per snapshot, different per snapshot and absent without a real secret (fail-closed)", () => {
    const secret = "unit-test-secret-0123456789abcdef";
    assert.equal(labPdfToken("snapA", secret), labPdfToken("snapA", secret));
    assert.notEqual(labPdfToken("snapA", secret), labPdfToken("snapB", secret));
    assert.notEqual(labPdfToken("snapA", secret), labPdfToken("snapA", `${secret}x`));
    assert.match(labPdfToken("snapA", secret)!, /^[A-Za-z0-9_-]{32}$/, "fits the public verify route token shape");
    assert.equal(labPdfToken("snapA", ""), null); // not `undefined`: that selects the env default (JWT_SECRET is set in CI)
    assert.equal(labPdfToken("snapA", "short"), null);
  });
});

describe("external intake: partners, claim codes, bodies", () => {
  const good = "s".repeat(32);
  it("partners are read from LAB_INTAKE_PARTNERS; a malformed entry, a short secret or a bad tenant is ignored (never half-used)", () => {
    const m = parseIntakePartners(`kx_partner_1:${good}:tenant_abc12345, bad, k:${good}:tenant_abc12345, kx_short:tooshort:tenant_abc12345, kx_ok_2:${good}:t, kx_partner_1:${good}x:other_tenant_1`);
    assert.deepEqual([...m.keys()], ["kx_partner_1"]);
    assert.equal(m.get("kx_partner_1")!.tenantId, "tenant_abc12345", "the first entry for a key wins");
    assert.equal(parseIntakePartners(undefined).size, 0);
    assert.equal(parseIntakePartners("").size, 0);
  });
  it("claim codes: right shape and alphabet, tolerant when typed, one-way hashed, and never accepted in a different shape", () => {
    const c = newClaimCode();
    assert.match(c, /^LAB-[A-HJKMNP-TV-Z2-9]{4}-[A-HJKMNP-TV-Z2-9]{4}-[A-HJKMNP-TV-Z2-9]{4}$/);
    assert.notEqual(newClaimCode(), c);
    const n = normaliseClaimCode(c)!;
    assert.equal(normaliseClaimCode(c.toLowerCase().replace(/-/g, " ")), n);
    assert.equal(hashClaimCode(n), hashClaimCode(normaliseClaimCode(c)!));
    assert.match(hashClaimCode(n), /^[a-f0-9]{64}$/);
    assert.ok(!hashClaimCode(n).includes(n));
    for (const bad of [undefined, null, 5, "", "LAB-1234", "XYZ-ABCD-EFGH-JKMN", `${c}0`, { code: c }]) assert.equal(normaliseClaimCode(bad), null, String(bad));
    assert.ok(CLAIM_CODE_MAX_ACTIVE_PER_PATIENT >= 1);
  });
  const body = (o: Record<string, unknown> = {}) => ({ idempotencyKey: "intake-key-0001", doctor: { name: "Dr Outside", licenceNo: "EG-12345", facility: "Other Clinic" }, tests: [{ nameEn: "Glucose fasting", loincNum: "2345-7" }], priority: "URGENT", clinicalInfo: "Thirst", orderDate: "2026-11-29", ...o });
  it("a doctor intake body is validated and cleaned; the doctor's name and licence number are required", () => {
    const r = parseDoctorIntake(body(), NOW);
    assert.equal(r.doctor.licenceNo, "EG-12345");
    assert.equal(r.priority, "URGENT");
    assert.equal(parseDoctorIntake(body({ priority: undefined }), NOW).priority, "ROUTINE");
    for (const bad of [body({ doctor: { name: "Dr X" } }), body({ doctor: { licenceNo: "EG-12345" } }), body({ doctor: undefined }), body({ idempotencyKey: "short" }), body({ idempotencyKey: undefined }), body({ priority: "NOW" }), body({ tests: [] }), body({ tests: "glucose" }), body({ tests: [{ nameEn: "x" }] }), body({ tests: [{ nameEn: "Glucose", loincNum: "abc" }] }), body({ tests: [{ nameEn: "Glucose" }, { nameEn: "glucose" }] }), body({ orderDate: "2026-12-30" }), body({ orderDate: "2019-01-01" }), body({ orderDate: "29/11/2026" }), null, "x"]) {
      assert.throws(() => parseDoctorIntake(bad, NOW), /./, JSON.stringify(bad).slice(0, 60));
    }
    assert.throws(() => parseDoctorIntake(body({ tests: Array.from({ length: 31 }, (_, i) => ({ nameEn: `Test ${i + 10}` })) }), NOW));
    assert.equal(parseDoctorIntake(body({ tests: Array.from({ length: 30 }, (_, i) => ({ nameEn: `Test ${i + 10}` })) }), NOW).tests.length, 30);
  });
  it("control characters and long text are cleaned, unknown fields are dropped, non-string values are ignored", () => {
    const r = parseDoctorIntake(body({ doctor: { name: "Dr\u0000 Out\nside", licenceNo: "EG-1\t2345", facility: 5 }, clinicalInfo: "x".repeat(900), admin: true, tests: [{ nameEn: "Glucose\u0007", isAdmin: 1, code: 7 }] }), NOW);
    assert.equal(r.doctor.name, "Dr Out side");
    assert.equal(r.doctor.licenceNo, "EG-1 2345");
    assert.equal(r.doctor.facility, undefined);
    assert.equal(r.clinicalInfo!.length, 500);
    assert.deepEqual(r.tests, [{ nameEn: "Glucose" }]);
    assert.equal("admin" in r, false);
  });
  it("the content digest ignores key order and changes with any content", () => {
    const a = externalContentDigest({ source: "EXTERNAL_DOCTOR", doctor: { name: "A", licenceNo: "1" }, tests: [{ nameEn: "G" }], priority: "ROUTINE" });
    const b = externalContentDigest({ priority: "ROUTINE", tests: [{ nameEn: "G" }], doctor: { licenceNo: "1", name: "A" }, source: "EXTERNAL_DOCTOR" });
    assert.equal(a, b);
    assert.notEqual(a, externalContentDigest({ source: "EXTERNAL_DOCTOR", doctor: { name: "A", licenceNo: "1" }, tests: [{ nameEn: "H" }], priority: "ROUTINE" }));
    assert.notEqual(a, externalContentDigest({ source: "PATIENT_UPLOAD", doctor: { name: "A", licenceNo: "1" }, tests: [{ nameEn: "G" }], priority: "ROUTINE" }));
  });
  it("tests are optional only where the caller says so (a patient upload may arrive as a picture only)", () => {
    assert.deepEqual(parseExternalTests(undefined, false), []);
    assert.throws(() => parseExternalTests(undefined, true));
    assert.equal(parseExternalTests([{ nameEn: "Glucose" }], false).length, 1);
  });
});

describe("patient upload: the bytes decide, not the name or the declared type", () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(50, 1)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 2)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 3)]);
  it("PDF, PNG and JPEG are recognised from their first bytes", () => {
    assert.equal(sniffDocument(pdf)!.mime, "application/pdf");
    assert.equal(sniffDocument(png)!.ext, "png");
    assert.equal(sniffDocument(jpg)!.ext, "jpg");
    for (const x of [Buffer.from("MZ\x90\x00 executable"), Buffer.from("<html><script>alert(1)</script>"), Buffer.from("GIF89a"), Buffer.alloc(0), Buffer.from("%PD")]) assert.equal(sniffDocument(x), null);
  });
  it("decodeUpload returns the bytes with a SHA-256, and refuses wrong encodings, empty and oversize files before decoding", () => {
    const ok = decodeUpload(pdf.toString("base64"));
    assert.equal(ok.type.mime, "application/pdf");
    assert.equal(ok.sha256.length, 64);
    assert.equal(ok.bytes.length, pdf.length);
    for (const bad of [undefined, 12, "", "not base64 !!", "data:application/pdf;base64,AAAA", Buffer.from("plain text, not a document").toString("base64"), Buffer.from("MZ executable").toString("base64")]) assert.throws(() => decodeUpload(bad), /./, String(bad).slice(0, 30));
    const big = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(EXTERNAL_MAX_DOCUMENT_BYTES, 1)]);
    assert.throws(() => decodeUpload(big.toString("base64")), (e: unknown) => JSON.stringify((e as { getResponse: () => unknown }).getResponse()).includes("UPLOAD_TOO_LARGE"));
    assert.doesNotThrow(() => decodeUpload(Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(EXTERNAL_MAX_DOCUMENT_BYTES - 5, 1)]).toString("base64")));
  });
});

describe("restricted-test list administration: value rules", () => {
  it("LOINC values must look like a LOINC number; other values are trimmed and bounded", () => {
    assert.equal(normalisePolicyValue("LOINC", " 2345-7 "), "2345-7");
    assert.throws(() => normalisePolicyValue("LOINC", "glucose"));
    assert.equal(normalisePolicyValue("NAME", "  HIV   antibody\u0000 "), "HIV antibody");
    assert.throws(() => normalisePolicyValue("NAME", "x"));
    assert.throws(() => normalisePolicyValue("CODE", "x".repeat(121)));
  });
});
