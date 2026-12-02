import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { InsuranceProviderController } from "./insurance-provider.controller";
import { InsuranceProviderService } from "./insurance-provider.service";
import { ClinicProviderHost } from "./provider-host.service";

/** E34 insurance port on Postgres, FIXTURE_TESTED only: nothing here reaches a real insurer, every answer is stamped SIMULATED. */
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const svc = new InsuranceProviderService(new ClinicProviderHost(p), p, new AuditService(p));
const ctl = new InsuranceProviderController(svc);
const stamp = Date.now();
const body = { payerCompanyId: "", memberId: "M-1001", serviceDate: "2026-12-01" };

describe("E34 insurance provider port", () => {
  let A: { id: string; fin: JwtUser; desk: JwtUser; payer: string }; let B: { fin: JwtUser };
  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    const org = async (tag: string) => {
      const tenantId = (await prisma.tenant.create({ data: { name: `E34 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
      const mk = async (role: UserRole, n: string) => { const u = await prisma.user.create({ data: { tenantId, email: `e34.${tag}.${n}.${stamp}@example.com`, passwordHash: "x", displayName: n, role } }); return { userId: u.id, tenantId, email: u.email, role, additionalRoles: [] } as unknown as JwtUser; };
      return { tenantId, fin: await mk(UserRole.FINANCE_OFFICER, "fin"), desk: await mk(UserRole.RECEPTIONIST, "desk") };
    };
    const a = await org("A"); const b = await org("B");
    const payer = await prisma.payerCompany.create({ data: { tenantId: a.tenantId, nameEn: "Payer A" } });
    A = { id: a.tenantId, fin: a.fin, desk: a.desk, payer: payer.id }; B = { fin: b.fin };
  });
  after(async () => { delete process.env.PROVIDER_INSURANCE_ENABLED; await prisma.$disconnect(); });

  it("flag OFF: both routes answer 404 and nothing is written", async () => {
    delete process.env.PROVIDER_INSURANCE_ENABLED;
    assert.throws(() => ctl.eligibility(A.fin, { ...body, payerCompanyId: A.payer }), NotFoundException);
    assert.throws(() => ctl.submit(A.fin, { ...body, payerCompanyId: A.payer, claimRef: "C-1", items: [{ code: "X1", amountMinor: 100 }] }), NotFoundException);
    assert.equal(Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>("select count(*) n from provider_audit where org_id=$1", A.id))[0].n), 0);
  });

  it("flag ON: eligibility and claim are stamped SIMULATED and audited; the MN-05 claim tables are untouched", async () => {
    process.env.PROVIDER_INSURANCE_ENABLED = "true";
    const e = await svc.eligibility(A.fin, { ...body, payerCompanyId: A.payer });
    assert.equal(e.provenance, "SIMULATED");
    assert.ok(["YES", "NO", "UNKNOWN"].includes(e.eligible));
    const c = await svc.submitClaim(A.fin, { ...body, payerCompanyId: A.payer, claimRef: `C-${stamp}`, items: [{ code: "X1", amountMinor: 15000 }] });
    assert.equal(c.provenance, "SIMULATED");
    assert.ok(c.payerClaimRef);
    assert.equal(await prisma.claimBatch.count({ where: { tenantId: A.id } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { tenantId: A.id, action: { in: ["INSURANCE_ELIGIBILITY_CHECKED", "INSURANCE_CLAIM_SUBMITTED"] } } }), 2);
  });

  it("roles, tenancy and input are enforced", async () => {
    process.env.PROVIDER_INSURANCE_ENABLED = "true";
    await assert.rejects(() => svc.eligibility(A.desk, { ...body, payerCompanyId: A.payer }), ForbiddenException);
    await assert.rejects(() => svc.eligibility(B.fin, { ...body, payerCompanyId: A.payer }), NotFoundException);
    await assert.rejects(() => svc.submitClaim(A.fin, { ...body, payerCompanyId: A.payer, claimRef: "C-2", items: [{ code: "X1", amountMinor: 1.5 }] }), /items must be/);
    await assert.rejects(() => svc.submitClaim(A.fin, { ...body, payerCompanyId: A.payer, claimRef: "C-3", items: [] }), /items must be/);
  });

  it("a retried claim with the same claimRef is not submitted twice", async () => {
    process.env.PROVIDER_INSURANCE_ENABLED = "true";
    const claim = { ...body, payerCompanyId: A.payer, claimRef: `C-retry-${stamp}`, items: [{ code: "X2", amountMinor: 500 }] };
    const first = await svc.submitClaim(A.fin, claim);
    const again = await svc.submitClaim(A.fin, claim).then((r) => r, (e: Error) => e);
    const outcome = again instanceof Error ? `refused:${again.message}` : again.payerClaimRef === first.payerClaimRef ? "same" : "different";
    assert.ok(outcome.startsWith("refused") || outcome === "same", `a retry must not create a second claim, got ${outcome}`);
  });
});
