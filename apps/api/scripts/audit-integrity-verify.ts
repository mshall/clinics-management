/**
 * E48 read-only audit-log tamper check (job). Usage:
 *   npx tsx scripts/audit-integrity-verify.ts [--tenant <id>] [--baseline <file.json>] [--out <file.json>]
 * Reads only. Prints one line per organisation; exit code 1 if tampering is suspected against the baseline, 0 otherwise.
 * The baseline file is { "<tenantId>": [{ "day": "YYYY-MM-DD", "digest": "<64 hex>" }, ...] } as written by --out on an earlier run.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { AuditIntegrityService } from "../src/audit/audit-integrity.service";
import { createPrismaClient } from "../src/prisma/create-prisma-client";
import type { PrismaService } from "../src/prisma/prisma.service";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const prisma = createPrismaClient();
  const svc = new AuditIntegrityService(prisma as unknown as PrismaService);
  const only = arg("--tenant");
  const baseline: Record<string, { day: string; digest: string }[]> = arg("--baseline") ? JSON.parse(readFileSync(arg("--baseline")!, "utf8")) : {};
  const tenants = await prisma.tenant.findMany({ where: only ? { id: only } : {}, select: { id: true, name: true }, orderBy: { createdAt: "asc" } });
  const out: Record<string, { day: string; digest: string }[]> = {};
  let bad = 0;
  for (const t of tenants) {
    const r = await svc.verify(t.id, baseline[t.id]);
    out[t.id] = r.days.map((d) => ({ day: d.day, digest: d.digest }));
    if (r.verdict === "TAMPERING_SUSPECTED") bad++;
    console.log(`${r.verdict.padEnd(30)} rows=${String(r.rows).padStart(8)} head=${r.headDigest.slice(0, 12)} warnings=${r.warnings.length} tenant=${t.id}${r.firstSuspectDay ? ` firstSuspectDay=${r.firstSuspectDay}` : ""}`);
  }
  if (arg("--out")) writeFileSync(arg("--out")!, JSON.stringify(out));
  await prisma.$disconnect();
  process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
