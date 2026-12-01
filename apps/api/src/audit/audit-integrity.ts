import { createHash } from "node:crypto";

/**
 * E48 audit tamper evidence (pure part). The audit log is append-only by convention; this module turns it into a verifiable hash chain
 * WITHOUT changing how rows are written: rows are read in (createdAt, id) order, each row is digested over its immutable fields, and the
 * digests are chained (`head = sha256(previousHead + rowDigest)`). The chain head at the close of every UTC day is the day digest.
 *
 * What it proves and what it does not: a digest taken on day D and stored OUTSIDE the database (a ticket, an object-locked bucket, a
 * monthly attestation) can later be compared with a fresh computation. If any row on or before D was changed, deleted, or inserted
 * back-dated, every digest from that point on differs, and the first differing day localises it. Without an external baseline the chain
 * is only a fingerprint (a person with write access could rewrite history and recompute): the report says so (`baseline: "NONE"`).
 */
export const GENESIS = "0".repeat(64);

export type AuditRowLite = {
  id: string;
  tenantId: string;
  actorId: string | null;
  clinicId: string | null;
  action: string;
  resource: string;
  resourceId: string | null;
  patientId: string | null;
  patientMrn: string | null;
  metadata: unknown;
  createdAt: Date;
};

/** Stable JSON: object keys sorted, undefined dropped. */
export function canonical(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function rowDigest(r: AuditRowLite): string {
  return sha(canonical([r.id, r.tenantId, r.actorId, r.clinicId, r.action, r.resource, r.resourceId, r.patientId, r.patientMrn, r.metadata, r.createdAt]));
}

export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

export type DayDigest = { day: string; count: number; digest: string };
export type Warning = { code: "ID_TIME_SKEW" | "FUTURE_DATED" | "ORDER_BY_ID_DISAGREES"; id: string; detail: string };

/** cuid v1 ids carry their creation time (base36, characters 1..8); other id shapes yield null. */
export function cuidTime(id: string): number | null {
  if (!/^c[0-9a-z]{24}$/.test(id)) return null;
  const t = parseInt(id.slice(1, 9), 36);
  return Number.isFinite(t) ? t : null;
}

export class AuditChain {
  private head = GENESIS;
  private days: DayDigest[] = [];
  private lastDay: string | null = null;
  readonly warnings: Warning[] = [];
  rows = 0;
  firstAt: Date | null = null;
  lastAt: Date | null = null;
  constructor(private readonly opts: { skewMs?: number; now?: () => number; maxWarnings?: number } = {}) {}

  /** Rows must be fed in (createdAt, id) ascending order. */
  add(r: AuditRowLite): void {
    const day = utcDay(r.createdAt);
    this.head = sha(this.head + rowDigest(r));
    if (this.lastDay === day) { const d = this.days[this.days.length - 1]!; d.count++; d.digest = this.head; }
    else { this.days.push({ day, count: 1, digest: this.head }); this.lastDay = day; }
    this.rows++;
    this.firstAt ??= r.createdAt;
    this.lastAt = r.createdAt;
    const max = this.opts.maxWarnings ?? 200;
    if (this.warnings.length >= max) return;
    const skew = this.opts.skewMs ?? 10 * 60_000;
    const idT = cuidTime(r.id);
    if (idT !== null && Math.abs(idT - r.createdAt.getTime()) > skew) this.warnings.push({ code: "ID_TIME_SKEW", id: r.id, detail: `id time ${new Date(idT).toISOString()} vs createdAt ${r.createdAt.toISOString()}` });
    if (r.createdAt.getTime() > (this.opts.now?.() ?? Date.now()) + skew) this.warnings.push({ code: "FUTURE_DATED", id: r.id, detail: r.createdAt.toISOString() });
  }

  result() { return { rows: this.rows, firstAt: this.firstAt, lastAt: this.lastAt, head: this.head, days: this.days.map((d) => ({ ...d })), warnings: [...this.warnings] }; }
}

export type Baseline = { day: string; digest: string }[];
export type Finding = { code: "DIGEST_MISMATCH" | "DAY_MISSING"; day: string; expected: string; actual: string | null };

/** Compares stored day digests with the freshly computed ones. A baseline day with no rows now (but rows then) is also a finding. */
export function compareWithBaseline(days: DayDigest[], baseline: Baseline): { findings: Finding[]; firstDay: string | null; verifiedThrough: string | null } {
  const byDay = new Map(days.map((d) => [d.day, d.digest]));
  const findings: Finding[] = [];
  let verifiedThrough: string | null = null;
  for (const b of [...baseline].sort((a, c) => a.day.localeCompare(c.day))) {
    const now = byDay.get(b.day) ?? null;
    if (now === null) findings.push({ code: "DAY_MISSING", day: b.day, expected: b.digest, actual: null });
    else if (now !== b.digest) findings.push({ code: "DIGEST_MISMATCH", day: b.day, expected: b.digest, actual: now });
    else if (!findings.length) verifiedThrough = b.day;
  }
  return { findings, firstDay: findings[0]?.day ?? null, verifiedThrough };
}
