import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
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
const safe = (s: string) => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const dayOk = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
export const digestKey = (tenantId: string, day: string): string => {
  if (!safe(tenantId) || !dayOk(day)) throw new Error("invalid tenant or day for a digest key");
  return `${DIGEST_PREFIX}${tenantId}/${day}.json`;
};
const parse = (text: string): DigestRecord | null => {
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
    if (!safe(tenantId)) throw new Error("invalid tenant");
    let names: string[] = [];
    try { names = await readdir(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; if ((e as NodeJS.ErrnoException).code === "EACCES") throw new DigestStoreUnauthorized("list", e); throw e; }
    const out: Baseline = [];
    for (const n of names.filter((x) => x.endsWith(".json")).sort()) { const r = parse(await readFile(join(dir, n), "utf8")); if (r) out.push({ day: r.day, digest: r.digest }); }
    return out;
  }
}

const isDenied = (e: unknown) => {
  const x = e as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return x?.$metadata?.httpStatusCode === 403 || ["AccessDenied", "AccessDeniedException", "Forbidden", "InvalidAccessKeyId", "SignatureDoesNotMatch", "ExpiredToken"].includes(String(x?.name ?? x?.Code));
};

/** S3 adapter: the EXISTING private bucket, key prefix `audit-digests/`. Needs s3:PutObject, s3:GetObject on `<bucket>/audit-digests/*` and s3:ListBucket on the bucket (prefix `audit-digests/`). */
export class S3AuditDigestStore implements AuditDigestStore {
  readonly kind = "s3" as const;
  private readonly client: S3Client;
  constructor(private readonly bucket: string, region: string, client?: S3Client) { this.client = client ?? new S3Client({ region }); }
  async put(rec: DigestRecord): Promise<PutResult> {
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: digestKey(rec.tenantId, rec.day), Body: JSON.stringify(rec), ContentType: "application/json", ServerSideEncryption: "AES256", IfNoneMatch: "*" }));
      return "WRITTEN";
    } catch (e) {
      const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (x?.$metadata?.httpStatusCode === 412 || x?.name === "PreconditionFailed") return "EXISTS";
      if (isDenied(e)) throw new DigestStoreUnauthorized("s3:PutObject", e);
      throw e;
    }
  }
  async list(tenantId: string): Promise<Baseline> {
    if (!safe(tenantId)) throw new Error("invalid tenant");
    const out: Baseline = [];
    try {
      let token: string | undefined;
      do {
        const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: `${DIGEST_PREFIX}${tenantId}/`, ContinuationToken: token }));
        for (const o of page.Contents ?? []) {
          if (!o.Key?.endsWith(".json")) continue;
          const got = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: o.Key }));
          const r = parse((await got.Body?.transformToString()) ?? "");
          if (r) out.push({ day: r.day, digest: r.digest });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } catch (e) {
      if (isDenied(e)) throw new DigestStoreUnauthorized("s3:ListBucket / s3:GetObject", e);
      throw e;
    }
    return out.sort((a, b) => a.day.localeCompare(b.day));
  }
}

/** `AUDIT_DIGEST_DIR` (local files) wins; else `S3_UPLOAD_BUCKET` (+ `AWS_REGION`); else null and the job logs that no store is configured. */
export function createAuditDigestStore(env: NodeJS.ProcessEnv = process.env): AuditDigestStore | null {
  const dir = env.AUDIT_DIGEST_DIR?.trim();
  if (dir) return new FileAuditDigestStore(dir);
  const bucket = env.S3_UPLOAD_BUCKET?.trim();
  if (bucket) return new S3AuditDigestStore(bucket, env.AWS_REGION?.trim() || "eu-central-1");
  return null;
}
