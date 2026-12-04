/**
 * CM07 SHADOW parity report (read only): derived invoice status and balance versus the money the pilot already closes on. Usage:
 *   npx tsx scripts/invoice-shadow-report.ts --month 2026-12 [--tenant <id>] [--json]
 *   npx tsx scripts/invoice-shadow-report.ts --from 2026-12-01 --to 2027-01-01 [--tenant <id>]
 * One READ ONLY snapshot; the database refuses any write. Prints counts, amounts and invoice ids only. Exit 0 parity holds or no data, 1 mismatches, 2 error.
 */
import { invoiceShadowReport } from "../src/invoices/invoice-shadow";
import { createPrismaClient } from "../src/prisma/create-prisma-client";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const month = arg("--month");
  let from: Date, to: Date;
  if (month) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("--month is YYYY-MM");
    from = new Date(`${month}-01T00:00:00Z`);
    to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  } else {
    const f = arg("--from"), t = arg("--to");
    if (!f || !t) throw new Error("give --month YYYY-MM or --from and --to (YYYY-MM-DD)");
    from = new Date(`${f}T00:00:00Z`); to = new Date(`${t}T00:00:00Z`);
  }
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new Error("invalid period");
  const prisma = createPrismaClient();
  try {
    const r = await invoiceShadowReport(prisma, { from, to, tenantId: arg("--tenant") });
    if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
    else {
      console.log(`CM07 invoice shadow ${r.from.slice(0, 10)} .. ${r.to.slice(0, 10)}: ${r.invoices} invoices, verdict ${r.verdict}`);
      for (const [s, v] of Object.entries(r.byStatus)) console.log(`  ${s.padEnd(10)} ${String(v.count).padStart(6)}  balance ${(v.balanceMinor / 100).toFixed(2)}`);
      for (const [c, v] of Object.entries(r.cashClose)) console.log(`  cash close ${c}: payments ${(v.paymentsMinor / 100).toFixed(2)}, allocated ${(v.allocatedMinor / 100).toFixed(2)}`);
      console.log(`  mismatches ${r.mismatches.count} ${JSON.stringify(r.mismatches.byKind)}`);
    }
    process.exit(r.verdict === "MISMATCHES" ? 1 : 0);
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => {
  console.error(`invoice shadow report failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
  process.exit(2);
});
