import { createHmac } from "node:crypto";
import type { PdfRow, PdfSection } from "../billing-platform/bilingual-pdf";
import type { LabSnapshotContent } from "./lab-order-snapshot";

/**
 * L-P1-1: the printable lab order. It prints the IMMUTABLE snapshot (never the live rows) with its full SHA-256 and a QR to the public check page.
 * The wording is deliberate: the platform attests that a verified practitioner issued this content. It is NOT described as a legal or electronic signature (D-L04).
 */
export type PrintedLabOrder = {
  content: LabSnapshotContent;
  version: number;
  digestSha256: string;
  /** "VERIFIED" or "<STATUS>:<REASON>" as recorded at issue. Anything but VERIFIED is printed as a warning. */
  prescriberVerification: string | null;
  verifyUrl: string;
};

export const LAB_PDF_ATTESTATION_EN = "Attested by the platform at issue. This is not a legal signature.";
export const LAB_PDF_ATTESTATION_AR = "موثّق من المنصة وقت الإصدار. هذا ليس توقيعًا قانونيًا.";

const day = (iso: string) => iso.slice(0, 10);
/** 64 hex characters on two lines so they fit and can be read back. */
export const digestLines = (d: string): [string, string] => [d.slice(0, 32), d.slice(32)];

function testLine(t: LabSnapshotContent["tests"][number], idx: number, lang: "en" | "ar"): string {
  const name = lang === "ar" && t.nameAr ? t.nameAr : t.nameEn;
  const bits = [t.loincNum ? `LOINC ${t.loincNum}` : null, t.labTestCode ? `${t.labTestCode}` : t.code ? `${t.code}` : null, t.specimenType ?? null, t.fasting === true ? (lang === "ar" ? "صيام" : "fasting") : null, t.unmapped ? (lang === "ar" ? "غير مرتبط بكود" : "unmapped") : null].filter(Boolean);
  return `${idx + 1}. ${name}${bits.length ? `  (${bits.join(", ")})` : ""}`;
}

export function labOrderPdfSections(p: PrintedLabOrder): PdfSection[] {
  const c = p.content;
  const [d1, d2] = digestLines(p.digestSha256);
  const unverified = p.prescriberVerification !== null && p.prescriberVerification !== "VERIFIED";
  const tele = c.visit?.type === "TELEMEDICINE";
  const ext = c.derivedFrom;
  const qr: PdfRow[] = [{ kind: "gap", height: 8 }, { kind: "qr", text: p.verifyUrl, size: 110 }];
  const common = (lang: "en" | "ar"): PdfRow[] => {
    const L = lang === "ar"
      ? { order: "طلب تحاليل", doctor: "الطبيب", licence: "رقم القيد", patient: "المريض", issued: "تاريخ الإصدار", valid: "صالح حتى", priority: "الأولوية", collect: "الجمع", version: "الإصدار", digest: "بصمة SHA-256", scan: "امسح رمز QR للتحقق من أن هذا الطلب ساري ولم يُلغَ.", tele: "طلب من زيارة فيديو", unver: "تنبيه: لم يتم التحقق من الطبيب وقت الإصدار.", ext: "أُعيد إصداره من طلب خارجي غير موثّق. ما ذكره الطبيب الخارجي لم يتحقق منه أحد.", info: "معلومات سريرية" }
      : { order: "Laboratory order", doctor: "Doctor", licence: "Licence no.", patient: "Patient", issued: "Issued", valid: "Valid until", priority: "Priority", collect: "Collection", version: "Version", digest: "SHA-256 digest", scan: "Scan the QR code to check this order is current and was not cancelled.", tele: "Placed from a video visit", unver: "Warning: the doctor was not verified when this order was issued.", ext: "Re-issued from an UNVERIFIED outside order. What the outside doctor claimed was not checked.", info: "Clinical information" };
    const rows: PdfRow[] = [
      { kind: "text", text: lang === "ar" ? c.clinic.nameAr?.trim() || c.clinic.nameEn : c.clinic.nameEn, size: 16, bold: true },
      { kind: "text", text: L.order, size: 13, bold: true },
      { kind: "pair", label: L.doctor, value: c.prescriber.displayName },
      ...(c.prescriber.licenceNo ? [{ kind: "pair", label: L.licence, value: c.prescriber.licenceNo } as PdfRow] : []),
      { kind: "pair", label: L.patient, value: c.patient.name },
      { kind: "pair", label: L.issued, value: day(c.issuedAt) },
      { kind: "pair", label: L.valid, value: day(c.validUntil) },
      { kind: "pair", label: L.priority, value: c.priority },
      { kind: "pair", label: L.collect, value: c.collectionType },
      { kind: "rule" },
      ...c.tests.map((t, i) => ({ kind: "text", text: testLine(t, i, lang), size: 11, bold: true }) as PdfRow),
    ];
    if (c.clinicalInfo) rows.push({ kind: "gap", height: 4 }, { kind: "pair", label: L.info, value: c.clinicalInfo, size: 10 });
    rows.push({ kind: "rule" });
    if (tele) rows.push({ kind: "text", text: L.tele, size: 9 });
    if (unverified) rows.push({ kind: "text", text: L.unver, size: 9, bold: true });
    if (ext) rows.push({ kind: "text", text: L.ext, size: 9, bold: true });
    rows.push({ kind: "text", text: lang === "ar" ? LAB_PDF_ATTESTATION_AR : LAB_PDF_ATTESTATION_EN, size: 9 });
    rows.push({ kind: "text", text: `${L.version} ${p.version}`, size: 8 }, { kind: "text", text: `${L.digest}:`, size: 8 }, { kind: "text", text: d1, size: 8 }, { kind: "text", text: d2, size: 8 });
    rows.push({ kind: "text", text: L.scan, size: 9 }, ...qr);
    return rows;
  };
  return [
    { direction: "rtl", rows: common("ar") },
    { direction: "ltr", rows: common("en") },
  ];
}

/**
 * The QR token of a snapshot's PDF. Deterministic (HMAC of the snapshot id under a server secret) so printing twice does not mint a second token, and the raw value is never stored:
 * only its hash is, in LabOrderVerificationToken, so a cancel or amend revokes it like any other token. Null when no secret is configured (fail-closed: no PDF).
 */
export function labPdfToken(snapshotId: string, secret: string | undefined = process.env.LAB_PDF_TOKEN_SECRET?.trim() || process.env.JWT_SECRET?.trim()): string | null {
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret).update(`lab-order-pdf|${snapshotId}`).digest("base64url").slice(0, 32);
}
