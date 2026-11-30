import { createHash, randomBytes } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { canonicalJson, sha256Hex } from "./rx-snapshot";

/**
 * Pure rules for orders that come from OUTSIDE the Clinic (patient upload, external-doctor intake). Nothing here verifies anyone: an outside order is stored UNVERIFIED and stays so.
 */
export const EXTERNAL_MAX_TESTS = 30;
export const EXTERNAL_MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const CLAIM_CODE_DEFAULT_TTL_HOURS = 72;
export const CLAIM_CODE_MAX_TTL_HOURS = 168;
export const CLAIM_CODE_MAX_ACTIVE_PER_PATIENT = 5;
export const EXTERNAL_UNVERIFIED_NOTE = "Received from outside the Clinic. Nobody here has verified the doctor or the order.";

export type IntakePartner = { keyId: string; secret: string; tenantId: string };

/** `LAB_INTAKE_PARTNERS=keyId:secret:tenantId,...`. A malformed entry or a short secret is ignored (fail closed), never half-used. */
export function parseIntakePartners(raw: string | undefined): Map<string, IntakePartner> {
  const out = new Map<string, IntakePartner>();
  for (const part of (raw ?? "").split(",")) {
    const [keyId, secret, tenantId] = part.trim().split(":");
    if (!keyId || !secret || !tenantId) continue;
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(keyId) || secret.length < 24 || !/^[A-Za-z0-9_-]{8,64}$/.test(tenantId)) continue;
    if (!out.has(keyId)) out.set(keyId, { keyId, secret, tenantId });
  }
  return out;
}

// ── claim code ──────────────────────────────────────────────────────────────────
const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no 0/O/1/I/L/U

export function newClaimCode(): string {
  const bytes = randomBytes(12);
  let s = "";
  for (let i = 0; i < 12; i++) s += ALPHABET[bytes[i]! % ALPHABET.length];
  return `LAB-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Case, spaces and dashes do not matter when a doctor types the code; anything of another shape is null. */
export function normaliseClaimCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.toUpperCase().replace(/[\s-]+/g, "");
  if (!/^LAB[A-Z0-9]{12}$/.test(t)) return null;
  return t;
}
export const hashClaimCode = (normalised: string) => createHash("sha256").update(`lab-claim|${normalised}`, "utf8").digest("hex");

// ── body ────────────────────────────────────────────────────────────────────────
export type ExternalTest = { nameEn: string; code?: string; loincNum?: string; nameAr?: string };
export type ExternalOrderInput = {
  idempotencyKey: string;
  doctor: { name: string; licenceNo: string; facility?: string };
  tests: ExternalTest[];
  priority: "ROUTINE" | "URGENT" | "STAT";
  clinicalInfo?: string;
  orderDate?: string;
};

const bad = (errorCode: string, message: string) => new BadRequestException({ message, errorCode });
/** Trim, drop control characters, bound the length. Anything but a string is treated as absent. */
export const clean = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : undefined;
};

export function parseExternalTests(raw: unknown, required: boolean): ExternalTest[] {
  if (raw === undefined && !required) return [];
  if (!Array.isArray(raw) || (required && !raw.length)) throw bad("INTAKE_TESTS", "At least one test is required");
  if (raw.length > EXTERNAL_MAX_TESTS) throw bad("INTAKE_TESTS", `At most ${EXTERNAL_MAX_TESTS} tests per order`);
  const seen = new Set<string>();
  return raw.map((t) => {
    const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
    const nameEn = clean(o.nameEn, 200);
    if (!nameEn || nameEn.length < 2) throw bad("INTAKE_TESTS", "Every test needs a name");
    const loincNum = clean(o.loincNum, 16);
    if (loincNum && !/^\d{1,7}-\d$/.test(loincNum)) throw bad("INTAKE_LOINC", "A LOINC number looks like 2345-7");
    const key = (loincNum ?? nameEn).toLowerCase();
    if (seen.has(key)) throw bad("INTAKE_TESTS", "The same test appears twice");
    seen.add(key);
    return { nameEn, ...(clean(o.code, 64) ? { code: clean(o.code, 64) } : {}), ...(loincNum ? { loincNum } : {}), ...(clean(o.nameAr, 200) ? { nameAr: clean(o.nameAr, 200) } : {}) };
  });
}

function parseDate(v: unknown, now: Date): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw bad("INTAKE_DATE", "orderDate must be YYYY-MM-DD");
  const t = Date.parse(`${v}T00:00:00Z`);
  if (t > now.getTime() + 86_400_000) throw bad("INTAKE_DATE", "orderDate cannot be in the future");
  if (t < now.getTime() - 5 * 365 * 86_400_000) throw bad("INTAKE_DATE", "orderDate is too old");
  return v;
}

/** The external doctor's request, validated and cleaned. The doctor's name and licence number are REQUIRED (a nameless order is refused) and are kept as claims only. */
export function parseDoctorIntake(body: unknown, now: Date = new Date()): ExternalOrderInput {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const key = clean(b.idempotencyKey, 120);
  if (!key || key.length < 8) throw bad("INTAKE_IDEMPOTENCY_KEY", "idempotencyKey (8 to 120 characters) is required");
  const d = (b.doctor && typeof b.doctor === "object" ? b.doctor : {}) as Record<string, unknown>;
  const name = clean(d.name, 200);
  const licenceNo = clean(d.licenceNo, 80);
  if (!name || name.length < 3) throw bad("INTAKE_DOCTOR", "doctor.name is required");
  if (!licenceNo || licenceNo.length < 3) throw bad("INTAKE_DOCTOR", "doctor.licenceNo is required");
  const priority = b.priority === undefined ? "ROUTINE" : b.priority;
  if (priority !== "ROUTINE" && priority !== "URGENT" && priority !== "STAT") throw bad("INTAKE_PRIORITY", "priority must be ROUTINE, URGENT or STAT");
  return {
    idempotencyKey: key,
    doctor: { name, licenceNo, ...(clean(d.facility, 200) ? { facility: clean(d.facility, 200) } : {}) },
    tests: parseExternalTests(b.tests, true),
    priority,
    ...(clean(b.clinicalInfo, 500) ? { clinicalInfo: clean(b.clinicalInfo, 500) } : {}),
    ...(parseDate(b.orderDate, now) ? { orderDate: parseDate(b.orderDate, now) } : {}),
  };
}

/** Same content = same digest, whatever the key order; used for replay detection and shown in the snapshot of an adopted order. */
export function externalContentDigest(parts: { source: string; doctor?: { name?: string; licenceNo?: string; facility?: string }; tests: ExternalTest[]; priority?: string; clinicalInfo?: string; orderDate?: string; documentSha256?: string | null }): string {
  return sha256Hex(canonicalJson({ ...parts, doctor: parts.doctor ?? null, documentSha256: parts.documentSha256 ?? null }));
}

// ── document ────────────────────────────────────────────────────────────────────
export function sniffDocument(buf: Buffer): { mime: "application/pdf" | "image/jpeg" | "image/png"; ext: "pdf" | "jpg" | "png" } | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  return null;
}

/** Decode a base64 upload strictly: only the standard alphabet, a size cap before decoding, and the bytes (not the name or declared type) decide the file type. */
export function decodeUpload(b64: unknown): { bytes: Buffer; type: NonNullable<ReturnType<typeof sniffDocument>>; sha256: string } {
  if (typeof b64 !== "string" || !b64.length) throw bad("UPLOAD_FILE_REQUIRED", "A file is required");
  if (b64.length > Math.ceil((EXTERNAL_MAX_DOCUMENT_BYTES * 4) / 3) + 4) throw new BadRequestException({ message: "The file is larger than 5 MB", errorCode: "UPLOAD_TOO_LARGE" });
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw bad("UPLOAD_ENCODING", "The file must be base64");
  const bytes = Buffer.from(b64, "base64");
  if (!bytes.length || bytes.length > EXTERNAL_MAX_DOCUMENT_BYTES) throw new BadRequestException({ message: "The file is larger than 5 MB", errorCode: "UPLOAD_TOO_LARGE" });
  const type = sniffDocument(bytes);
  if (!type) throw bad("UPLOAD_TYPE", "Only PDF, JPEG or PNG files are accepted");
  return { bytes, type, sha256: createHash("sha256").update(bytes).digest("hex") };
}
