import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { type AuditDigestStore, DigestStoreUnauthorized } from "./audit-digest-store";
import { createAuditDigestStore } from "./audit-digest-store.factory";
import { compareWithBaseline, type Finding } from "./audit-integrity";
import { AuditIntegrityService, auditIntegrityEnabled } from "./audit-integrity.service";

export type DigestRunSummary = {
  at: string;
  status: "OK" | "TAMPERING_SUSPECTED" | "SKIPPED_NO_STORE" | "SKIPPED_UNAUTHORIZED" | "ERROR";
  store: "s3" | "file" | null;
  tenants: number;
  daysWritten: number;
  daysVerified: number;
  findings: { tenantId: string; items: Finding[] }[];
  message?: string;
};

const utcToday = (now: Date) => now.toISOString().slice(0, 10);

/**
 * E48 daily job: for every organisation with audit rows, (1) compare the database with the digests stored earlier for every CLOSED UTC day, reporting each
 * mismatch to the log, then (2) store the digest of every closed day not stored yet (write-once). Reads the audit table, writes only to the digest store.
 * A store the process may not use (missing S3 permission) or no store at all is logged and skipped; it never throws and never affects requests.
 */
@Injectable()
export class AuditDigestService {
  private readonly log = new Logger("AuditIntegrity");
  lastRun: DigestRunSummary | null = null;
  /** Overridable by tests; a plain property (not a constructor parameter) so Nest injects only the two services. */
  storeFactory: () => AuditDigestStore | null = () => createAuditDigestStore();
  constructor(private readonly prisma: PrismaService, private readonly integrity: AuditIntegrityService) {}

  async runOnce(now = new Date(), onlyTenantId?: string): Promise<DigestRunSummary> {
    const base: DigestRunSummary = { at: now.toISOString(), status: "OK", store: null, tenants: 0, daysWritten: 0, daysVerified: 0, findings: [] };
    const store = this.storeFactory();
    if (!store) {
      this.log.warn("audit digest job skipped: no store configured (set S3_UPLOAD_BUCKET, or AUDIT_DIGEST_DIR for local files)");
      return (this.lastRun = { ...base, status: "SKIPPED_NO_STORE", message: "no digest store configured" });
    }
    base.store = store.kind;
    try {
      const tenants = await this.prisma.auditLog.groupBy({ by: ["tenantId"], where: onlyTenantId ? { tenantId: onlyTenantId } : {} });
      const today = utcToday(now);
      for (const { tenantId } of tenants) {
        base.tenants++;
        const c = await this.integrity.compute(tenantId);
        const closed = c.days.filter((d) => d.day < today);
        const stored = await store.list(tenantId);
        const cmp = compareWithBaseline(c.days, stored);
        base.daysVerified += stored.length - cmp.findings.length;
        if (cmp.findings.length) {
          base.findings.push({ tenantId, items: cmp.findings });
          this.log.error(`TAMPERING_SUSPECTED tenant=${tenantId} firstSuspectDay=${cmp.firstDay} mismatches=${cmp.findings.length} (database differs from the stored day digests)`);
        }
        const have = new Set(stored.map((s) => s.day));
        for (const d of closed) {
          if (have.has(d.day)) continue;
          if (cmp.findings.length) break; // never store new evidence on top of a chain that already fails verification
          if ((await store.put({ tenantId, day: d.day, digest: d.digest, rows: c.rows, dayCount: d.count, computedAt: now.toISOString() })) === "WRITTEN") base.daysWritten++;
        }
      }
      base.status = base.findings.length ? "TAMPERING_SUSPECTED" : "OK";
      this.log.log(`audit digest job: ${base.status} tenants=${base.tenants} written=${base.daysWritten} verified=${base.daysVerified} store=${store.kind}`);
    } catch (e) {
      if (e instanceof DigestStoreUnauthorized) {
        base.status = "SKIPPED_UNAUTHORIZED";
        base.message = e.message;
        this.log.warn(`audit digest job skipped: ${e.message}. Add the IAM permission documented in Docs/PHASE0_ENGINES.md to the API task role; nothing was changed.`);
      } else {
        base.status = "ERROR";
        base.message = e instanceof Error ? e.message : String(e);
        this.log.error(`audit digest job failed: ${base.message}`);
      }
    }
    return (this.lastRun = base);
  }

  /** Read-only: the database compared with what the store holds now, for one organisation. */
  async verifyAgainstStore(tenantId: string) {
    const store = this.storeFactory();
    if (!store) return { store: null, storeStatus: "NO_STORE" as const, report: await this.integrity.verify(tenantId), lastRun: this.lastRun };
    try {
      const baseline = await store.list(tenantId);
      return { store: store.kind, storeStatus: baseline.length ? ("COMPARED" as const) : ("STORE_EMPTY" as const), report: await this.integrity.verify(tenantId, baseline.length ? baseline : undefined), lastRun: this.lastRun };
    } catch (e) {
      if (e instanceof DigestStoreUnauthorized) return { store: store.kind, storeStatus: "STORE_UNAUTHORIZED" as const, report: await this.integrity.verify(tenantId), lastRun: this.lastRun };
      throw e;
    }
  }
}

const CHECK_MS = 5 * 60_000;
/** One run per UTC day at 02:00 (checked every five minutes, in-memory last-run day; the store is write-once, so a second instance repeating the run is harmless). */
@Injectable()
export class AuditDigestScheduler implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private lastDay = "";
  constructor(private readonly digest: AuditDigestService) {}
  static due(now: Date, lastDay: string): boolean { return now.getUTCHours() === 2 && utcToday(now) !== lastDay; }
  async tick(now = new Date()) {
    if (!auditIntegrityEnabled() || !AuditDigestScheduler.due(now, this.lastDay)) return null;
    this.lastDay = utcToday(now);
    return this.digest.runOnce(now);
  }
  onModuleInit() {
    if (!auditIntegrityEnabled()) return;
    this.timer = setInterval(() => void this.tick().catch(() => undefined), CHECK_MS);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
}
