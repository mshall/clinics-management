import type { Prisma } from "@prisma/client";

/**
 * Admin-facing view of an audit row: masked metadata, field-level before/after changes, outcome and
 * client fingerprint. Pure functions so the masking rules are unit-tested on their own.
 */

/** Secrets: the value is never shown, not even its length. */
const SECRET_KEY_RE =
  /(password|passcode|secret|token|otp|api[-_]?key|authorization|cookie|signature|private[-_]?key|pin(code)?$|cvv|card(number)?$|iban|totp|mfa|recovery)/i;

/** Clinical or personal free text: shown only as "hidden" (the field changed, not what it says). */
const CLINICAL_KEY_RE =
  /(comment|note|diagnos|complaint|history|instruction|medication|drug|allerg|finding|symptom|treatment|prescription|dosage|clinical|vital|lab[-_]?result|report[-_]?text|address|national[-_]?id|passport|date[-_]?of[-_]?birth|dob|phone|transcript|first[-_]?name|last[-_]?name|full[-_]?name|patient[-_]?name)/i;

export const AUDIT_SECRET_MASK = "[hidden: secret]";
export const AUDIT_CLINICAL_MASK = "[hidden: clinical or personal]";

const MAX_DEPTH = 6;
const MAX_STRING = 500;

export function maskAuditValue(key: string, value: unknown, depth = 0): unknown {
  if (SECRET_KEY_RE.test(key)) return value == null ? value : AUDIT_SECRET_MASK;
  if (CLINICAL_KEY_RE.test(key)) return value == null || value === "" ? value : AUDIT_CLINICAL_MASK;
  return maskAuditTree(value, depth + 1);
}

function maskAuditTree(value: unknown, depth: number): unknown {
  if (value == null) return value;
  if (depth > MAX_DEPTH) return "[…]";
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => maskAuditTree(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskAuditValue(k, v, depth);
    return out;
  }
  return value;
}

/** Masked copy of the stored metadata (never mutates the input). */
export function maskAuditMetadata(meta: unknown): Record<string, unknown> | null {
  if (meta == null || typeof meta !== "object" || Array.isArray(meta)) return null;
  return maskAuditTree(meta, 0) as Record<string, unknown>;
}

export type AuditFieldChange = { field: string; before: unknown; after: unknown };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Field-level changes from masked metadata: before/after snapshots when the handler recorded them,
 * otherwise the submitted body fields (after only; the previous value was not captured).
 */
export function auditFieldChanges(masked: Record<string, unknown> | null): AuditFieldChange[] {
  if (!masked) return [];
  const before = masked.before;
  const after = masked.after;
  if (isPlainObject(before) || isPlainObject(after)) {
    const b = isPlainObject(before) ? before : {};
    const a = isPlainObject(after) ? after : {};
    const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
    const out: AuditFieldChange[] = [];
    for (const field of keys) {
      if (!sameValue(b[field], a[field])) out.push({ field, before: b[field] ?? null, after: a[field] ?? null });
    }
    return out;
  }
  if (isPlainObject(masked.body)) {
    return Object.entries(masked.body).map(([field, value]) => ({ field, before: null, after: value }));
  }
  return [];
}

export type AuditOutcome = "SUCCESS" | "DENIED" | "FAILED";

export function auditOutcome(masked: Record<string, unknown> | null): AuditOutcome {
  const raw = String(masked?.outcome ?? "").toUpperCase();
  if (raw === "DENIED" || raw === "FAILED") return raw;
  return "SUCCESS";
}

export function auditClient(masked: Record<string, unknown> | null): { userAgent: string | null; ipHash: string | null } | null {
  const c = masked?.client;
  if (!isPlainObject(c)) return null;
  const userAgent = typeof c.userAgent === "string" ? c.userAgent : null;
  const ipHash = typeof c.ipHash === "string" ? c.ipHash : null;
  if (!userAgent && !ipHash) return null;
  return { userAgent, ipHash };
}

/** Action-type filter buckets used by the admin audit page. */
export const AUDIT_ACTION_TYPES = ["create", "update", "delete", "view", "login", "permission", "denied"] as const;
export type AuditActionType = (typeof AUDIT_ACTION_TYPES)[number];

const PERMISSION_ACTIONS = [
  "USER_ACCESS_LEVELS_CHANGED",
  "USER_PRIMARY_ROLE_CHANGED",
  "UPDATE_USERNAVTAB",
  "UPDATE_ROLE_NAV_TABS",
];

export function auditActionTypeWhere(type: string | undefined): Prisma.AuditLogWhereInput | null {
  const t = (type ?? "").trim().toLowerCase();
  switch (t) {
    case "create":
      return { action: { startsWith: "CREATE_" } };
    case "update":
      return { action: { startsWith: "UPDATE_" } };
    case "delete":
      return { OR: [{ action: { startsWith: "DELETE_" } }, { action: { startsWith: "BULK_DELETE_" } }] };
    case "view":
      return { action: { startsWith: "VIEW_" } };
    case "login":
      return { action: { in: ["LOGIN", "LOGOUT"] } };
    case "permission":
      return {
        OR: [
          { action: { in: PERMISSION_ACTIONS } },
          { resource: { in: ["UserNavTab", "role nav tabs", "user-clinic-privilege-grants"] } },
        ],
      };
    case "denied":
      return { action: { endsWith: "_DENIED" } };
    default:
      return null;
  }
}
