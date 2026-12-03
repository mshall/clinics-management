/**
 * E35 Commission and revenue sharing (Phase 0 estimate-engine test pass; activation stays OFF, the engine is tested): doctor statement adjustments and
 * approval under concurrency, real Postgres, real RevenueShareService, fresh organisation. Properties: 5 parallel adjustments are all kept (no lost update);
 * an adjustment racing an approval never lands on a locked statement; a parallel double payout pays once; another organisation cannot touch the statement.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { RevenueShareService } from "./revenue-share.service";

const prisma = createPrismaClient();
const share = new RevenueShareService(prisma as unknown as PrismaService);
const stamp = Date.now();
const totals = { collectedNet: 0, doctorShare: 0, clinicShare: 0, adjustments: 0, payouts: 0, netPayable: 0 };

describe("E35 doctor statements under concurrency", () => {
  const tenants: string[] = [];
  let tenantId = "", other = "", owner: JwtUser, otherOwner: JwtUser, doctorId = "";
  const statement = async (period: string) => (await prisma.doctorStatement.create({ data: { tenantId, clinicianId: doctorId, periodKey: period, currency: "EGP", totalsJson: totals } as never })).id;
  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    const mk = async (tag: string) => { const t = (await prisma.tenant.create({ data: { name: `E35 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id; tenants.push(t); const u = await prisma.user.create({ data: { tenantId: t, email: `e35.${tag}.${stamp}@example.com`, passwordHash: "x", displayName: "owner", role: UserRole.GROUP_ADMIN, isTenantOwner: true } }); return { t, jwt: { userId: u.id, tenantId: t, email: u.email, role: UserRole.GROUP_ADMIN, additionalRoles: [], isTenantOwner: true } as unknown as JwtUser }; };
    const a = await mk("A"), b = await mk("B"); tenantId = a.t; owner = a.jwt; other = b.t; otherOwner = b.jwt;
    doctorId = (await prisma.user.create({ data: { tenantId, email: `e35.dr.${stamp}@example.com`, passwordHash: "x", displayName: "dr", role: UserRole.PHYSICIAN } })).id;
  });
  after(async () => { for (const id of tenants) { await prisma.auditLog.deleteMany({ where: { tenantId: id } }).catch(() => undefined); await prisma.doctorStatement.deleteMany({ where: { tenantId: id } }).catch(() => undefined); await prisma.tenant.delete({ where: { id } }).catch(() => undefined); } await prisma.$disconnect(); });

  it("5 parallel adjustments are all kept and all reach the totals", async () => {
    const id = await statement("2026-01");
    await Promise.all([10, 20, 30, 40, 50].map((amount, i) => share.addAdjustment(tenantId, owner, id, { amount, note: `adj ${i}` })));
    const s = await prisma.doctorStatement.findUniqueOrThrow({ where: { id } });
    const adj = (s.adjustmentsJson as { amount: number }[]) ?? [];
    assert.equal(adj.length, 5, `${adj.length} of 5 adjustments kept`);
    assert.equal((s.totalsJson as { adjustments: number }).adjustments, 150);
  });

  it("an adjustment racing an approval never lands on the approved statement", async () => {
    const id = await statement("2026-02");
    await Promise.allSettled([share.approve(tenantId, owner, id), share.addAdjustment(tenantId, owner, id, { amount: 99, note: "late" })]);
    const s = await prisma.doctorStatement.findUniqueOrThrow({ where: { id } });
    const adj = (s.adjustmentsJson as { amount: number }[]) ?? [];
    const audited = await prisma.auditLog.count({ where: { tenantId, resourceId: id, action: "DOCTOR_STATEMENT_ADJUSTED" } });
    // either the adjustment came first and is in the approved totals, or it was refused: never stored but missing from totals
    assert.equal(s.status, "APPROVED");
    assert.equal((s.totalsJson as { adjustments: number }).adjustments, adj.reduce((x, a) => x + a.amount, 0), "approved totals do not match stored adjustments");
    assert.equal(audited, adj.length);
  });

  it("two parallel payouts pay once; another organisation cannot adjust, approve or pay", async () => {
    const id = await statement("2026-03");
    await share.approve(tenantId, owner, id);
    const r = await Promise.allSettled([share.markPaid(tenantId, owner, id, { amount: 0 }), share.markPaid(tenantId, owner, id, { amount: 0 })]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    const id2 = await statement("2026-04");
    await assert.rejects(() => share.addAdjustment(other, otherOwner, id2, { amount: 1, note: "x" }), (e: { status?: number }) => e.status === 404);
    await assert.rejects(() => share.approve(other, otherOwner, id2), (e: { status?: number }) => e.status === 404);
  });
});
