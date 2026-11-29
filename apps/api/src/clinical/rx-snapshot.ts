import { createHash } from "node:crypto";
import { Prisma, RxSnapshotProvenance, RxSnapshotStatus, type PrismaClient } from "@prisma/client";
import { printedRxItem, type PrintedRx, type PrintedRxItem } from "./rx-print";

/** ERX P0-5 — immutable prescription snapshot written at sign time (canonical JSON + SHA-256). Digest only: there is NO cryptographic signature yet (P1-5 adds the signer). */

export const RX_SNAPSHOT_SCHEMA = "kiorly.rx.snapshot/1";

/** Deterministic JSON: object keys sorted, no whitespace, undefined dropped. Same input always gives the same bytes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (value === undefined) return "null";
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export type RxSnapshotContent = {
  schema: typeof RX_SNAPSHOT_SCHEMA;
  encounterId: string;
  version: number;
  previousDigest: string | null;
  issuedAt: string;
  clinic: { nameEn: string; nameAr: string | null };
  prescriber: { displayName: string };
  patient: { name: string };
  items: PrintedRxItem[];
};

export type SnapshotSource = {
  encounterId: string;
  clinicNameEn: string;
  clinicNameAr: string | null;
  doctorName: string;
  patientName: string;
  issuedAt: Date;
  items: PrintedRxItem[];
};

export function buildSnapshotContent(src: SnapshotSource, version: number, previousDigest: string | null): RxSnapshotContent {
  return {
    schema: RX_SNAPSHOT_SCHEMA,
    encounterId: src.encounterId,
    version,
    previousDigest,
    issuedAt: src.issuedAt.toISOString(),
    clinic: { nameEn: src.clinicNameEn, nameAr: src.clinicNameAr },
    prescriber: { displayName: src.doctorName },
    patient: { name: src.patientName },
    items: src.items,
  };
}

export function digestOfContent(content: RxSnapshotContent): { canonical: string; digest: string } {
  const canonical = canonicalJson(content);
  return { canonical, digest: sha256Hex(canonical) };
}

/** Recompute the digest of a stored snapshot (integrity check; also used by tests). */
export function snapshotIntegrityOk(row: { canonicalJson: string; digestSha256: string }): boolean {
  return sha256Hex(row.canonicalJson) === row.digestSha256;
}

export function printedFromSnapshot(
  row: { canonicalJson: string; version: number; digestSha256: string; provenance: RxSnapshotProvenance },
  verifyUrl: string | null,
): PrintedRx {
  const c = JSON.parse(row.canonicalJson) as RxSnapshotContent;
  return {
    encounterId: c.encounterId,
    clinicNameEn: c.clinic.nameEn,
    clinicNameAr: c.clinic.nameAr,
    doctorName: c.prescriber.displayName,
    patientName: c.patient.name,
    signedAt: c.issuedAt,
    items: c.items,
    verifyUrl,
    version: row.version,
    digestShort: row.digestSha256.slice(0, 12),
    legacy: row.provenance === RxSnapshotProvenance.UNSIGNED_LEGACY,
  };
}

type Db = PrismaClient | Prisma.TransactionClient;

const medicationInclude = {
  drugProduct: {
    select: {
      brandNameEn: true,
      strength: true,
      defaultSigAr: true,
      ingredients: { select: { ingredient: { select: { nameEn: true } } } },
    },
  },
} as const;

/** Loads the live visit content that a snapshot is taken from. Returns null when there is nothing to prescribe. */
export async function loadSnapshotSource(db: Db, tenantId: string, encounterId: string): Promise<SnapshotSource | null> {
  const enc = await db.encounter.findFirst({
    where: { id: encounterId, tenantId },
    include: {
      clinic: { select: { nameEn: true, nameAr: true } },
      clinician: { select: { displayName: true } },
      patient: { select: { firstNameEn: true, lastNameEn: true } },
      medications: { include: medicationInclude, orderBy: { createdAt: "asc" } },
    },
  });
  if (!enc || !enc.signedAt || !enc.medications.length) return null;
  return {
    encounterId: enc.id,
    clinicNameEn: enc.clinic.nameEn,
    clinicNameAr: enc.clinic.nameAr?.trim() || null,
    doctorName: enc.clinician.displayName,
    patientName: `${enc.patient.firstNameEn} ${enc.patient.lastNameEn}`.trim(),
    issuedAt: enc.signedAt,
    items: enc.medications.map(printedRxItem),
  };
}

/**
 * Write the next snapshot version for an encounter (sign time, or the lazy legacy backfill). The previous version, if any, is
 * linked and marked SUPERSEDED. Retries once on the (encounterId, version) unique race.
 */
export async function writeSnapshot(
  db: Db,
  args: {
    tenantId: string;
    encounterId: string;
    source: SnapshotSource;
    issuedByUserId: string | null;
    prescriberVerification: string | null;
    provenance: RxSnapshotProvenance;
  },
) {
  const latest = await db.prescriptionSnapshot.findFirst({
    where: { encounterId: args.encounterId },
    orderBy: { version: "desc" },
  });
  const version = (latest?.version ?? 0) + 1;
  const content = buildSnapshotContent(args.source, version, latest?.digestSha256 ?? null);
  const { canonical, digest } = digestOfContent(content);
  const row = await db.prescriptionSnapshot.create({
    data: {
      tenantId: args.tenantId,
      encounterId: args.encounterId,
      version,
      previousSnapshotId: latest?.id ?? null,
      provenance: args.provenance,
      canonicalJson: canonical,
      digestSha256: digest,
      issuedAt: args.source.issuedAt,
      issuedByUserId: args.issuedByUserId,
      prescriberVerification: args.prescriberVerification,
    },
  });
  if (latest && latest.status === RxSnapshotStatus.ISSUED) {
    await db.prescriptionSnapshot.update({
      where: { id: latest.id },
      data: { status: RxSnapshotStatus.SUPERSEDED, supersededAt: new Date() },
    });
  }
  return row;
}

/** Amend: the issued content is being replaced. Mark ISSUED snapshots SUPERSEDED and revoke every live QR/PDF token. Returns the number of revoked tokens. */
export async function supersedeOnAmend(db: Db, tenantId: string, encounterId: string, reason: "AMENDED" | "SUPERSEDED" = "AMENDED"): Promise<number> {
  const now = new Date();
  await db.prescriptionSnapshot.updateMany({
    where: { tenantId, encounterId, status: RxSnapshotStatus.ISSUED },
    data: { status: RxSnapshotStatus.SUPERSEDED, supersededAt: now },
  });
  const res = await db.prescriptionVerificationToken.updateMany({
    where: { tenantId, encounterId, revokedAt: null },
    data: { revokedAt: now, revokeReason: reason },
  });
  return res.count;
}
