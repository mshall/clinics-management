/**
 * CM02 SHADOW parity report per message family (read only). Usage:
 *   npx tsx scripts/comms-parity-report.ts [--since <ISO>] [--until <ISO>] [--tenant <id>] [--min-sample 30] [--json]
 * Counts and opaque message ids only. Exit code 0 when every family with traffic holds parity, 1 otherwise, 2 on error. Switches nothing.
 */
import { commsParityReport } from "../src/comms-hub/comms-parity";
import { createPrismaClient } from "../src/prisma/create-prisma-client";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const to = arg("--until") ? new Date(arg("--until")!) : new Date();
  const from = arg("--since") ? new Date(arg("--since")!) : new Date(to.getTime() - 30 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error("--since/--until must be ISO date-times");
  const prisma = createPrismaClient();
  try {
    const r = await commsParityReport(prisma, { from, to, tenantId: arg("--tenant"), minSample: arg("--min-sample") ? Number(arg("--min-sample")) : undefined });
    if (process.argv.includes("--json")) console.log(JSON.stringify(r));
    else {
      console.log(`comms SHADOW parity ${r.from} .. ${r.to} (read only; min sample ${r.minSample}; nothing switched)`);
      for (const [name, f] of Object.entries(r.families)) {
        console.log(`${name.padEnd(14)} ${f.verdict.padEnd(20)} messages ${f.messages}  shadowed ${f.shadowed}  match ${f.matches}  mismatch ${f.mismatches}  not shadowed ${f.notShadowed}`);
        if (f.mismatches) console.log(`               kinds ${JSON.stringify(f.mismatchKinds)}  hub codes ${JSON.stringify(f.hubRefusalCodes)}  sample ids ${f.sampleMismatchIds.join(",")}`);
      }
      console.log(`not routable (no hub purpose for the template): ${r.notRoutable}`);
      console.log(r.note);
    }
    process.exitCode = Object.values(r.families).every((f) => f.verdict === "PARITY_HOLDS" || f.verdict === "NO_TRAFFIC") ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}
if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
