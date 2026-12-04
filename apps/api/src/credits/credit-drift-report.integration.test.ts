/**
 * W-7 drift report (scripts/credit-drift-report.ts), real Postgres: counts a wallet whose balance no longer equals its ledger and lots, reports amounts only
 * (no organisation or wallet id in the output), changes nothing, and counts the repairs the daily maintenance logged afterwards.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { CreditReason, Prisma } from "@prisma/client";
import { creditDriftReport } from "../../scripts/credit-drift-report";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { CreditWalletService } from "./credit-wallet.service";

const prisma = createPrismaClient();
const svc = prisma as unknown as PrismaService;
const suffix = `drift-${Date.now()}`;

describe("credit drift report (read only)", () => {
  let tenantId = "";
  const wallet = new CreditWalletService(svc);
  before(async () => {
    await prisma.$connect();
    const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    tenantId = (await prisma.tenant.create({ data: { name: `D ${suffix}`, nameAr: `D ${suffix}`, baseCurrency: "EGP", marketId: market.id, deploymentCell: "frankfurt" } })).id;
    await wallet.grantInTransaction({ tenantId, amount: new Prisma.Decimal("40"), reason: CreditReason.GOODWILL, note: "seed" });
  });
  after(async () => { await prisma.$disconnect(); });

  it("a drifted wallet is counted with its amount, nothing identifies it, the report writes nothing; the repair afterwards is counted", async () => {
    const since = new Date();
    const before = await creditDriftReport(prisma, since);
    const w = await prisma.creditWallet.findUniqueOrThrow({ where: { tenantId } });
    await prisma.creditWallet.update({ where: { id: w.id }, data: { balance: w.balance.add(new Prisma.Decimal("2.50")) } }); // the kind of drift the race left
    const r = await creditDriftReport(prisma, since);
    assert.equal(r.ledgerDrift.wallets, before.ledgerDrift.wallets + 1);
    assert.equal(r.ledgerDrift.totalAbsMinor - before.ledgerDrift.totalAbsMinor, 250);
    assert.ok(r.ledgerDrift.overStatedMinor - before.ledgerDrift.overStatedMinor >= 250);
    assert.equal(r.lotDrift.wallets, before.lotDrift.wallets + 1);
    const text = JSON.stringify(r);
    assert.equal(text.includes(tenantId) || text.includes(w.id) || text.includes(suffix), false, "no organisation or wallet id in the report");
    assert.equal((await prisma.creditWallet.findUniqueOrThrow({ where: { id: w.id } })).balance.toFixed(2), "42.50", "the report changed nothing");

    await wallet.runDailyCreditMaintenance(); // the fixed repair corrects it and logs credit.balance_reconciled
    const fixed = await creditDriftReport(prisma, since);
    assert.equal((await prisma.creditWallet.findUniqueOrThrow({ where: { id: w.id } })).balance.toFixed(2), "40.00");
    assert.ok((fixed.repairsSince?.repairs ?? 0) >= 1);
    assert.ok((fixed.repairsSince?.correctedAbsMinor ?? 0) >= 250);
    assert.ok(fixed.ledgerDrift.wallets <= before.ledgerDrift.wallets);
  });
});
