import { canonicalJson, sha256Hex, snapshotIntegrityOk } from "./rx-snapshot";

/**
 * Radiology programme, Clinic half — immutable, versioned electronic radiology referral. Same pattern as the lab order and Rx snapshots
 * (canonical JSON, SHA-256, version chain, DB trigger); the canonical JSON and hash primitives are the Rx snapshot's, not a copy.
 * Trust level is PLATFORM_ATTESTED: the platform attests that a verified practitioner issued this content. It is NOT a legal signature.
 */
export const RADIOLOGY_SNAPSHOT_SCHEMA = "kiorly.radiology-referral.snapshot/1";
export const RADIOLOGY_TRUST_LEVEL = "PLATFORM_ATTESTED" as const;

/** Closed modality list of contracts 1.19.0 (RadiologyReferralIssued.modality). */
export const RADIOLOGY_MODALITIES = ["XR", "US", "CT", "MR", "MG", "DX", "NM", "PT", "FL", "BMD", "OPG", "CBCT", "CEPH", "OTHER"] as const;
export type RadiologyModality = (typeof RADIOLOGY_MODALITIES)[number];
export const RADIOLOGY_PRIORITIES = ["ROUTINE", "URGENT", "STAT"] as const;
export type RadiologyPriority = (typeof RADIOLOGY_PRIORITIES)[number];
export const RADIOLOGY_LATERALITIES = ["LEFT", "RIGHT", "BILATERAL", "NA"] as const;
export type RadiologyLaterality = (typeof RADIOLOGY_LATERALITIES)[number];

export type RadiologyExam = {
  code?: string;
  nameEn: string;
  nameAr?: string;
  bodyRegion?: string;
  laterality?: RadiologyLaterality;
  /** true = with contrast, false = without; absent = not stated. */
  contrast?: boolean;
};

export type RadiologySnapshotContent = {
  schema: typeof RADIOLOGY_SNAPSHOT_SCHEMA;
  referralId: string;
  version: number;
  previousDigest: string | null;
  issuedAt: string;
  validUntil: string;
  trustLevel: typeof RADIOLOGY_TRUST_LEVEL;
  modality: RadiologyModality;
  priority: RadiologyPriority;
  clinicalInfo: string | null;
  preferredCentre: { id: string; name: string } | null;
  clinic: { id: string; nameEn: string; nameAr: string | null };
  patient: { ref: string; name: string };
  prescriber: { userId: string; displayName: string; licenceNo: string | null; licenceVerified: boolean; profession: string | null; specialty: string | null };
  exams: RadiologyExam[];
};

export type RadiologySnapshotSource = Omit<RadiologySnapshotContent, "schema" | "version" | "previousDigest" | "trustLevel" | "issuedAt" | "validUntil"> & { issuedAt: Date; validUntil: Date };

export function buildRadiologySnapshotContent(src: RadiologySnapshotSource, version: number, previousDigest: string | null): RadiologySnapshotContent {
  return {
    schema: RADIOLOGY_SNAPSHOT_SCHEMA,
    referralId: src.referralId,
    version,
    previousDigest,
    issuedAt: src.issuedAt.toISOString(),
    validUntil: src.validUntil.toISOString(),
    trustLevel: RADIOLOGY_TRUST_LEVEL,
    modality: src.modality,
    priority: src.priority,
    clinicalInfo: src.clinicalInfo,
    preferredCentre: src.preferredCentre,
    clinic: src.clinic,
    patient: src.patient,
    prescriber: src.prescriber,
    exams: src.exams,
  };
}

export function digestOfRadiologyContent(content: RadiologySnapshotContent): { canonical: string; digest: string } {
  const canonical = canonicalJson(content);
  return { canonical, digest: sha256Hex(canonical) };
}

export const radiologySnapshotIntegrityOk = snapshotIntegrityOk;

// ── validity policy ─────────────────────────────────────────────────────────────
export const DEFAULT_RADIOLOGY_REFERRAL_VALIDITY_DAYS = 30;
/** Hard caps by priority: an urgent or STAT referral must not stay open for a month. */
export const RADIOLOGY_PRIORITY_VALIDITY_CAP_DAYS: Record<RadiologyPriority, number> = { ROUTINE: 365, URGENT: 7, STAT: 2 };

/** Market pack `clinicalConfig.radiologyReferralValidityDays` (1 to 365) when valid, else 30. A referral never has no expiry; STAT and URGENT are capped. */
export function radiologyReferralValidityDays(clinicalConfig: unknown, priority: RadiologyPriority): number {
  const cfg = clinicalConfig && typeof clinicalConfig === "object" ? (clinicalConfig as Record<string, unknown>) : {};
  const raw = Number(cfg.radiologyReferralValidityDays);
  const base = Number.isFinite(raw) && raw >= 1 && raw <= 365 ? Math.floor(raw) : DEFAULT_RADIOLOGY_REFERRAL_VALIDITY_DAYS;
  return Math.min(base, RADIOLOGY_PRIORITY_VALIDITY_CAP_DAYS[priority]);
}

export function radiologyReferralValidUntil(issuedAt: Date, clinicalConfig: unknown, priority: RadiologyPriority): Date {
  return new Date(issuedAt.getTime() + radiologyReferralValidityDays(clinicalConfig, priority) * 86_400_000);
}

// ── duplicate detection ─────────────────────────────────────────────────────────
const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Two requested exams are the same when the catalogue codes match or the normalised English names match (and the laterality does not differ when both state it). */
export function sameExam(a: RadiologyExam, b: RadiologyExam): boolean {
  const lat = !a.laterality || !b.laterality || a.laterality === "NA" || b.laterality === "NA" || a.laterality === b.laterality;
  if (!lat) return false;
  if (a.code?.trim() && b.code?.trim() && a.code.trim().toLowerCase() === b.code.trim().toLowerCase()) return true;
  return norm(a.nameEn) === norm(b.nameEn);
}

export function overlappingExams(mine: RadiologyExam[], theirs: RadiologyExam[]): RadiologyExam[] {
  return mine.filter((m) => theirs.some((t) => sameExam(m, t)));
}

// ── contract 1.19.0 event builders ──────────────────────────────────────────────
export type RadiologyIssuedSnapshotRow = { canonicalJson: string; digestSha256: string; version: number; issuedAt: Date; validUntil: Date; trustLevel: string };

/** The id of one version of the referral: the referral id for version 1, `<referralId>:v<N>` later (same convention as PrescriptionIssued and LabOrderIssued). */
export function radiologyReferralVersionId(referralId: string, version: number): string {
  return version <= 1 ? referralId : `${referralId}:v${version}`;
}

/**
 * RadiologyReferralIssued data. By contract it carries ids, modality, priority, times, the digest and the consent token only. It carries NO exam text, no clinical
 * information and NEVER the opaque referral reference (the patient-facing token): that is shown to the patient only.
 */
export function radiologyReferralIssuedData(
  snap: RadiologyIssuedSnapshotRow,
  extra: { encounterId?: string | null; clinicId: string; patientRef: string; consentToken: string },
): Record<string, unknown> {
  const c = JSON.parse(snap.canonicalJson) as RadiologySnapshotContent;
  return {
    referralId: radiologyReferralVersionId(c.referralId, snap.version),
    clinicId: extra.clinicId,
    ...(extra.encounterId ? { encounterId: extra.encounterId } : {}),
    patientRef: extra.patientRef,
    version: snap.version,
    modality: c.modality,
    priority: c.priority,
    issuedAt: snap.issuedAt.toISOString(),
    validUntil: snap.validUntil.toISOString(),
    digestSha256: snap.digestSha256,
    trustLevel: snap.trustLevel,
    consentToken: extra.consentToken,
  };
}

export const RADIOLOGY_CANCEL_REASONS = ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "DUPLICATE", "OTHER"] as const;
export const RADIOLOGY_SUPERSEDE_REASONS = ["AMENDED", "MODALITY_CHANGED", "CORRECTED", "OTHER"] as const;
export type RadiologyCancelReason = (typeof RADIOLOGY_CANCEL_REASONS)[number];
export type RadiologySupersedeReason = (typeof RADIOLOGY_SUPERSEDE_REASONS)[number];

export function radiologyReferralCancelledData(p: { referralId: string; version: number; clinicId: string; patientRef: string; reasonCode: RadiologyCancelReason; cancelledAt: Date }): Record<string, unknown> {
  return { referralId: radiologyReferralVersionId(p.referralId, p.version), clinicId: p.clinicId, patientRef: p.patientRef, version: p.version, reasonCode: p.reasonCode, cancelledAt: p.cancelledAt.toISOString() };
}

export function radiologyReferralSupersededData(p: { referralId: string; version: number; clinicId: string; patientRef: string; reasonCode: RadiologySupersedeReason; supersededAt: Date }): Record<string, unknown> {
  return {
    referralId: radiologyReferralVersionId(p.referralId, p.version),
    supersededBy: radiologyReferralVersionId(p.referralId, p.version + 1),
    clinicId: p.clinicId,
    patientRef: p.patientRef,
    version: p.version,
    supersededByVersion: p.version + 1,
    reasonCode: p.reasonCode,
    supersededAt: p.supersededAt.toISOString(),
  };
}

/** MODALITY_CHANGED when the modality differs; AMENDED otherwise. */
export function inferRadiologySupersedeReason(before: RadiologyModality, after: RadiologyModality): RadiologySupersedeReason {
  return before !== after ? "MODALITY_CHANGED" : "AMENDED";
}
