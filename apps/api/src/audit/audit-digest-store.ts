import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Baseline } from "./audit-integrity";

/**
 * E48 baseline store: where the daily audit day-digests are kept OUTSIDE the audit table, so a later run can compare the database with them.
 * One small JSON object per organisation and day, WRITE-ONCE (an existing day is never overwritten: the first digest is the evidence).
 * Contents: ids, counts and hashes only; no audit row content.
 */
export interface DigestRecord { tenantId: string; day: string; digest: string; rows: number; dayCount: number; computedAt: string }
export type PutResult = "WRITTEN" | "EXISTS";
export interface AuditDigestStore {
  readonly kind: "s3" | "file";
  put(rec: DigestRecord): Promise<PutResult>;
  list(tenantId: string): Promise<Baseline>;
}

/** The store cannot be used because the caller is not allowed to (S3 AccessDenied and friends). The job logs it and skips; it never throws into the application. */
export class DigestStoreUnauthorized extends Error {
  constructor(readonly op: string, cause?: unknown) {
    super(`audit digest store: not authorised to ${op}`);
    this.name = "DigestStoreUnauthorized";
    (this as { cause?: unknown }).cause = cause;
  }
}

export const DIGEST_PREFIX = "audit-digests/";
export const safeDigestId = (s: string) => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const dayOk = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
export const digestKey = (tenantId: string, day: string): string => {
  if (!safeDigestId(tenantId) || !dayOk(day)) throw new Error("invalid tenant or day for a digest key");
  return `${DIGEST_PREFIX}${tenantId}/${day}.json`;
};
export const parseDigestRecord = (text: string): DigestRecord | null => {
  try { const r = JSON.parse(text) as DigestRecord; return r && dayOk(r.day) && /^[0-9a-f]{64}$/.test(r.digest) ? r : null; } catch { return null; }
};

/** Local-file adapter (tests, and a development fallback). */
export class FileAuditDigestStore implements AuditDigestStore {
  readonly kind = "file" as const;
  constructor(private readonly root: string) {}
  async put(rec: DigestRecord): Promise<PutResult> {
    const file = join(this.root, digestKey(rec.tenantId, rec.day));
    await mkdir(join(file, ".."), { recursive: true });
    try { await writeFile(file, JSON.stringify(rec), { flag: "wx" }); return "WRITTEN"; } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return "EXISTS"; if ((e as NodeJS.ErrnoException).code === "EACCES" || (e as NodeJS.ErrnoException).code === "EPERM") throw new DigestStoreUnauthorized("write", e); throw e; }
  }
  async list(tenantId: string): Promise<Baseline> {
    const dir = join(this.root, DIGEST_PREFIX, tenantId);
    if (!safeDigestId(tenantId)) throw new Error("invalid tenant");
    let names: string[] = [];
    try { names = await readdir(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; if ((e as NodeJS.ErrnoException).code === "EACCES") throw new DigestStoreUnauthorized("list", e); throw e; }
    const out: Baseline = [];
    for (const n of names.filter((x) => x.endsWith(".json")).sort()) { const r = parseDigestRecord(await readFile(join(dir, n), "utf8")); if (r) out.push({ day: r.day, digest: r.digest }); }
    return out;
  }
}
