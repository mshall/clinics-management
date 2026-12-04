/**
 * W-7 credit drift report (read only), for verifying the credit-repair race fix on a live database. Usage:
 *   npx tsx scripts/credit-drift-report.ts [--since <ISO date-time>] [--json]
 * For every provider credit wallet it compares the stored balance with the sum of its ledger (W-7) and with the remaining amount of its grant lots.
 * Prints counts and amounts only: no organisation, wallet, patient or person identifier, no names. The provider wallet holds no patient data.
 * --since: also counts the balance repairs the daily maintenance logged since that moment (audit action credit.balance_reconciled), with their total.
 * Everything runs in one READ ONLY, REPEATABLE READ transaction (one consistent snapshot; the database refuses any write).
 * Exit code: 0 no drift, 1 drift found, 2 error.
 */
import { Prisma } from "@prisma/client";
import { createPrismaClient } from "../src/prisma/create-prisma-client";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const toMinor = (d: Prisma.Decimal | string | number | null | undefined) => Math.round(Number(d ?? 0) * 100);

export type DriftReport = {
  generatedAt: string;
  wallets: number;
  ledgerDrift: { wallets: number; totalAbsMinor: number; maxAbsMinor: number; overStatedMinor: number; underStatedMinor: number };
  lotDrift: { wallets: number; totalAbsMinor: number; maxAbsMinor: number };
  byCurrency: Record<string, { wallets: number; ledgerDriftWallets: number; ledgerDriftAbsMinor: number }>;
  buckets: Record<"upTo1" | "upTo100" | "upTo1000" | "over1000", number>;
  repairsSince?: { since: string; repairs: number; correctedAbsMinor: number };
};

type Row = { currency: string; balance: Prisma.Decimal; ledger: Prisma.Decimal | null; lots: Prisma.Decimal | null };

export async function creditDriftReport(prisma: ReturnType<typeof createPrismaClient>, since?: Date): Promise<DriftReport> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const rows = await tx.$queryRaw<Row[]>`
      SELECT w."currency" AS currency, w."balance" AS balance,
             (SELECT COALESCE(SUM(e."amount"), 0) FROM "CreditLedgerEntry" e WHERE e."walletId" = w."id") AS ledger,
             (SELECT COALESCE(SUM(e."remaining"), 0) FROM "CreditLedgerEntry" e WHERE e."walletId" = w."id" AND e."type" = 'GRANT' AND e."remaining" > 0) AS lots
      FROM "CreditWallet" w`;
    const r: DriftReport = { generatedAt: new Date().toISOString(), wallets: rows.length, ledgerDrift: { wallets: 0, totalAbsMinor: 0, maxAbsMinor: 0, overStatedMinor: 0, underStatedMinor: 0 }, lotDrift: { wallets: 0, totalAbsMinor: 0, maxAbsMinor: 0 }, byCurrency: {}, buckets: { upTo1: 0, upTo100: 0, upTo1000: 0, over1000: 0 } };
    for (const w of rows) {
      const balance = toMinor(w.balance), ledger = toMinor(w.ledger), lots = toMinor(w.lots);
      const c = (r.byCurrency[w.currency || "?"] ??= { wallets: 0, ledgerDriftWallets: 0, ledgerDriftAbsMinor: 0 });
      c.wallets++;
      const d = balance - ledger;
      if (d !== 0) {
        const abs = Math.abs(d);
        r.ledgerDrift.wallets++;
        r.ledgerDrift.totalAbsMinor += abs;
        r.ledgerDrift.maxAbsMinor = Math.max(r.ledgerDrift.maxAbsMinor, abs);
        if (d > 0) r.ledgerDrift.overStatedMinor += d; else r.ledgerDrift.underStatedMinor += -d;
        c.ledgerDriftWallets++;
        c.ledgerDriftAbsMinor += abs;
        r.buckets[abs <= 100 ? "upTo1" : abs <= 10_000 ? "upTo100" : abs <= 100_000 ? "upTo1000" : "over1000"]++;
      }
      const l = Math.abs(balance - lots);
      if (l !== 0) {
        r.lotDrift.wallets++;
        r.lotDrift.totalAbsMinor += l;
        r.lotDrift.maxAbsMinor = Math.max(r.lotDrift.maxAbsMinor, l);
      }
    }
    if (since) {
      const repairs = await tx.$queryRaw<{ n: bigint; abs: Prisma.Decimal | null }[]>`
        SELECT COUNT(*) AS n, COALESCE(SUM(ABS((a."metadata"->>'computedBalance')::numeric - (a."metadata"->>'previousBalance')::numeric)), 0) AS abs
        FROM "AuditLog" a WHERE a."action" = 'credit.balance_reconciled' AND a."createdAt" >= ${since}`;
      r.repairsSince = { since: since.toISOString(), repairs: Number(repairs[0]?.n ?? 0), correctedAbsMinor: toMinor(repairs[0]?.abs) };
    }
    return r;
  });
}

async function main() {
  const since = arg("--since") ? new Date(arg("--since")!) : undefined;
  if (since && Number.isNaN(since.getTime())) throw new Error("--since must be an ISO date-time");
  const prisma = createPrismaClient();
  try {
    const r = await creditDriftReport(prisma, since);
    if (process.argv.includes("--json")) console.log(JSON.stringify(r));
    else {
      const money = (m: number) => (m / 100).toFixed(2);
      console.log(`credit drift report ${r.generatedAt} (read only; counts and amounts only)`);
      console.log(`wallets checked                 ${r.wallets}`);
      console.log(`balance != sum(ledger)          ${r.ledgerDrift.wallets} wallet(s), total ${money(r.ledgerDrift.totalAbsMinor)}, largest ${money(r.ledgerDrift.maxAbsMinor)} (over ${money(r.ledgerDrift.overStatedMinor)}, under ${money(r.ledgerDrift.underStatedMinor)})`);
      console.log(`balance != sum(remaining lots)  ${r.lotDrift.wallets} wallet(s), total ${money(r.lotDrift.totalAbsMinor)}, largest ${money(r.lotDrift.maxAbsMinor)}`);
      console.log(`drift size (wallets)            <=1: ${r.buckets.upTo1}  <=100: ${r.buckets.upTo100}  <=1000: ${r.buckets.upTo1000}  >1000: ${r.buckets.over1000}`);
      for (const [cur, c] of Object.entries(r.byCurrency)) console.log(`  ${cur}: ${c.wallets} wallet(s), ${c.ledgerDriftWallets} drifted, ${money(c.ledgerDriftAbsMinor)}`);
      if (r.repairsSince) console.log(`repairs logged since ${r.repairsSince.since}: ${r.repairsSince.repairs}, total corrected ${money(r.repairsSince.correctedAbsMinor)}`);
    }
    process.exitCode = r.ledgerDrift.wallets || r.lotDrift.wallets ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}
if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
