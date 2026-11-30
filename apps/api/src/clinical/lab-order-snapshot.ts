import { canonicalJson, sha256Hex, snapshotIntegrityOk } from "./rx-snapshot";

/**
 * L-P1-1 — immutable, versioned electronic laboratory order. Same pattern as the Rx snapshot (canonical JSON, SHA-256, version chain,
 * DB trigger); the canonical JSON and hash primitives are the ones the Rx snapshot uses, not a copy.
 * Trust level is PLATFORM_ATTESTED: the platform attests that a verified practitioner issued this content. It is NOT a legal signature (D-L04 default).
 */
export const LAB_SNAPSHOT_SCHEMA = "kiorly.lab-order.snapshot/1";
export const LAB_TRUST_LEVEL = "PLATFORM_ATTESTED" as const;

export type LabPriority = "ROUTINE" | "URGENT" | "STAT";
export type LabCollection = "LAB_VISIT" | "HOME" | "EITHER";

export type LabSnapshotTest = {
  code?: string;
  loincNum?: string;
  labTestCode?: string;
  nameEn: string;
  nameAr?: string;
  specimenType?: string;
  fasting?: boolean;
  /** true = free text with no catalogue or LOINC mapping (allowed, flagged). */
  unmapped: boolean;
};

export type LabSnapshotContent = {
  schema: typeof LAB_SNAPSHOT_SCHEMA;
  orderId: string;
  version: number;
  previousDigest: string | null;
  issuedAt: string;
  validUntil: string;
  trustLevel: typeof LAB_TRUST_LEVEL;
  priority: LabPriority;
  collectionType: LabCollection;
  clinicalInfo: string | null;
  preferredLab: { id: string; name: string } | null;
  clinic: { id: string; nameEn: string; nameAr: string | null };
  patient: { ref: string; name: string };
  prescriber: { userId: string; displayName: string; licenceNo: string | null; licenceVerified: boolean; profession: string | null; specialty: string | null };
  tests: LabSnapshotTest[];
  /** Present only for an order placed from a telehealth visit (an in-person order has no key, so its digests are unchanged). */
  visit?: { type: "TELEMEDICINE"; sessionId: string; appointmentId: string };
  /** Present only when a Clinic doctor re-issued an UNVERIFIED outside order. The claims below are what the outside doctor said, never verified here. */
  derivedFrom?: { externalOrderId: string; source: "PATIENT_UPLOAD" | "EXTERNAL_DOCTOR"; contentSha256: string; claimedDoctorName: string | null; verification: "UNVERIFIED" };
};

export type LabSnapshotSource = Omit<LabSnapshotContent, "schema" | "version" | "previousDigest" | "trustLevel" | "issuedAt" | "validUntil"> & { issuedAt: Date; validUntil: Date };

export function buildLabSnapshotContent(src: LabSnapshotSource, version: number, previousDigest: string | null): LabSnapshotContent {
  return {
    schema: LAB_SNAPSHOT_SCHEMA,
    orderId: src.orderId,
    version,
    previousDigest,
    issuedAt: src.issuedAt.toISOString(),
    validUntil: src.validUntil.toISOString(),
    trustLevel: LAB_TRUST_LEVEL,
    priority: src.priority,
    collectionType: src.collectionType,
    clinicalInfo: src.clinicalInfo,
    preferredLab: src.preferredLab,
    clinic: src.clinic,
    patient: src.patient,
    prescriber: src.prescriber,
    tests: src.tests,
    ...(src.visit ? { visit: src.visit } : {}),
    ...(src.derivedFrom ? { derivedFrom: src.derivedFrom } : {}),
  };
}

export function digestOfLabContent(content: LabSnapshotContent): { canonical: string; digest: string } {
  const canonical = canonicalJson(content);
  return { canonical, digest: sha256Hex(canonical) };
}

export const labSnapshotIntegrityOk = snapshotIntegrityOk;

// ── validity policy ─────────────────────────────────────────────────────────────
export const DEFAULT_LAB_ORDER_VALIDITY_DAYS = 30;
/** Hard caps by priority: an urgent or STAT order must not stay open for a month. */
export const PRIORITY_VALIDITY_CAP_DAYS: Record<LabPriority, number> = { ROUTINE: 365, URGENT: 7, STAT: 2 };

/**
 * Validity of an order in days. Market pack `clinicalConfig.labOrderValidityDays` (1 to 365) when set and valid; otherwise the fail-safe default of 30 days.
 * An order never has no expiry. STAT and URGENT are capped (2 and 7 days) whatever the setting says.
 */
export function labOrderValidityDays(clinicalConfig: unknown, priority: LabPriority): number {
  const cfg = clinicalConfig && typeof clinicalConfig === "object" ? (clinicalConfig as Record<string, unknown>) : {};
  const raw = Number(cfg.labOrderValidityDays);
  const base = Number.isFinite(raw) && raw >= 1 && raw <= 365 ? Math.floor(raw) : DEFAULT_LAB_ORDER_VALIDITY_DAYS;
  return Math.min(base, PRIORITY_VALIDITY_CAP_DAYS[priority]);
}

export function labOrderValidUntil(issuedAt: Date, clinicalConfig: unknown, priority: LabPriority): Date {
  return new Date(issuedAt.getTime() + labOrderValidityDays(clinicalConfig, priority) * 86_400_000);
}

// ── test keys (duplicate detection) ─────────────────────────────────────────────
const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Stable identity of a test across orders: LOINC, else lab test code, else catalogue code, else the normalised English name. */
export function testKeys(t: { loincNum?: string | null; labTestCode?: string | null; code?: string | null; nameEn: string }): string[] {
  const keys: string[] = [];
  if (t.loincNum?.trim()) keys.push(`loinc:${t.loincNum.trim()}`);
  if (t.labTestCode?.trim()) keys.push(`lab:${t.labTestCode.trim().toLowerCase()}`);
  if (t.code?.trim()) keys.push(`code:${t.code.trim().toLowerCase()}`);
  keys.push(`name:${norm(t.nameEn)}`);
  return keys;
}

/** Two tests are the same when any strong key (loinc, lab code, catalogue code) matches, or the normalised names match. */
export function sameTest(a: Parameters<typeof testKeys>[0], b: Parameters<typeof testKeys>[0]): boolean {
  const kb = new Set(testKeys(b));
  return testKeys(a).some((k) => kb.has(k));
}

export function overlappingTests<A extends Parameters<typeof testKeys>[0], B extends Parameters<typeof testKeys>[0]>(mine: A[], theirs: B[]): { mine: A; theirs: B }[] {
  const out: { mine: A; theirs: B }[] = [];
  for (const m of mine) for (const t of theirs) if (sameTest(m, t)) { out.push({ mine: m, theirs: t }); break; }
  return out;
}

// ── contract 1.17.0 event builders ──────────────────────────────────────────────
export type LabIssuedSnapshotRow = { canonicalJson: string; digestSha256: string; version: number; issuedAt: Date; validUntil: Date; trustLevel: string };

/** The id of one version of the order: the order id for version 1, `<orderId>:v<N>` later (same convention as PrescriptionIssued). */
export function labOrderVersionId(orderId: string, version: number): string {
  return version <= 1 ? orderId : `${orderId}:v${version}`;
}

export function labOrderIssuedData(
  snap: LabIssuedSnapshotRow,
  extra: { encounterId?: string | null; clinicId: string; patientRef: string; consentToken: string },
): Record<string, unknown> {
  const c = JSON.parse(snap.canonicalJson) as LabSnapshotContent;
  return {
    labOrderId: labOrderVersionId(c.orderId, snap.version),
    issuerKind: "KIORLY_CLINIC",
    ...(extra.encounterId ? { encounterId: extra.encounterId } : {}),
    clinicId: extra.clinicId,
    patientRef: extra.patientRef,
    version: snap.version,
    priority: c.priority,
    collectionType: c.collectionType,
    tests: c.tests.map((t) => ({
      ...(t.code ? { code: t.code.slice(0, 64) } : {}),
      ...(t.loincNum ? { loincNum: t.loincNum.slice(0, 16) } : {}),
      nameEn: t.nameEn.slice(0, 200),
      ...(t.nameAr ? { nameAr: t.nameAr.slice(0, 200) } : {}),
      ...(t.specimenType ? { specimenType: t.specimenType.slice(0, 80) } : {}),
      ...(typeof t.fasting === "boolean" ? { fasting: t.fasting } : {}),
    })),
    ...(c.clinicalInfo ? { clinicalInfo: c.clinicalInfo.slice(0, 500) } : {}),
    validUntil: snap.validUntil.toISOString(),
    issuedAt: snap.issuedAt.toISOString(),
    digestSha256: snap.digestSha256,
    trustLevel: snap.trustLevel,
    prescriber: {
      id: c.prescriber.userId,
      name: c.prescriber.displayName.slice(0, 200),
      ...(c.prescriber.licenceNo ? { licenceNo: c.prescriber.licenceNo.slice(0, 80) } : {}),
      licenceVerified: c.prescriber.licenceVerified,
      ...(c.prescriber.profession ? { profession: c.prescriber.profession } : {}),
      ...(c.prescriber.specialty ? { specialty: c.prescriber.specialty } : {}),
      facility: { id: c.clinic.id, name: c.clinic.nameEn.slice(0, 200), ...(c.clinic.nameAr ? { nameAr: c.clinic.nameAr.slice(0, 200) } : {}) },
    },
    consentToken: extra.consentToken,
  };
}

export const LAB_CANCEL_REASONS = ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "DUPLICATE", "OTHER"] as const;
export const LAB_SUPERSEDE_REASONS = ["AMENDED", "TESTS_ADDED", "TESTS_REMOVED", "CORRECTED", "OTHER"] as const;
export type LabCancelReason = (typeof LAB_CANCEL_REASONS)[number];
export type LabSupersedeReason = (typeof LAB_SUPERSEDE_REASONS)[number];

export function labOrderCancelledData(p: { orderId: string; version: number; clinicId: string; patientRef: string; reasonCode: LabCancelReason; cancelledAt: Date }): Record<string, unknown> {
  return { labOrderId: labOrderVersionId(p.orderId, p.version), clinicId: p.clinicId, patientRef: p.patientRef, version: p.version, reasonCode: p.reasonCode, cancelledAt: p.cancelledAt.toISOString() };
}

export function labOrderSupersededData(p: { orderId: string; version: number; clinicId: string; patientRef: string; reasonCode: LabSupersedeReason; supersededAt: Date }): Record<string, unknown> {
  return {
    labOrderId: labOrderVersionId(p.orderId, p.version),
    supersededBy: labOrderVersionId(p.orderId, p.version + 1),
    clinicId: p.clinicId,
    patientRef: p.patientRef,
    version: p.version,
    supersededByVersion: p.version + 1,
    reasonCode: p.reasonCode,
    supersededAt: p.supersededAt.toISOString(),
  };
}

/** TESTS_ADDED / TESTS_REMOVED when the change is purely that; AMENDED when both or other fields changed. */
export function inferSupersedeReason(before: LabSnapshotTest[], after: LabSnapshotTest[]): LabSupersedeReason {
  const added = after.some((a) => !before.some((b) => sameTest(a, b)));
  const removed = before.some((b) => !after.some((a) => sameTest(a, b)));
  if (added && !removed) return "TESTS_ADDED";
  if (removed && !added) return "TESTS_REMOVED";
  return "AMENDED";
}
