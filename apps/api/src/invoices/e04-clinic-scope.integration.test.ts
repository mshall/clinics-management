/**
 * E04 Organisation management (Phase 0 estimate-engine test pass): branch scope inside one organisation and the organisation boundary, real Postgres, real
 * InvoicesService. A clinic admin / branch manager scoped to clinic 1 cannot read, list or invoice clinic 2's visits; a group admin sees both; another
 * organisation sees neither; removing the scope row removes access at once.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { InvoicesService } from "./invoices.service";

const prisma = createPrismaClient();
const svc = new InvoicesService(prisma as unknown as PrismaService, {} as never);
const stamp = Date.now();
const forbidden = (e: unknown) => [403, 404].includes((e as { status?: number }).status ?? 0);

describe("E04 branch scope and organisation boundary", () => {
  const tenants: string[] = [];
  let tenantId = "", c1 = "", c2 = "", enc1 = "", enc2 = "", inv1 = "", inv2 = "";
  let group: JwtUser, branch1: JwtUser, manager1: JwtUser, foreign: JwtUser, foreignTenant = "";
  const jwt = (tid: string, id: string, email: string, role: UserRole) => ({ userId: id, tenantId: tid, email, role, additionalRoles: [], isTenantOwner: false }) as unknown as JwtUser;

  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    const mkTenant = async (tag: string) => { const t = await prisma.tenant.create({ data: { name: `E04 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } }); tenants.push(t.id); return t.id; };
    const mkClinic = (tid: string, tag: string) => prisma.clinic.create({ data: { tenantId: tid, nameEn: `E04 ${tag}`, nameAr: "ف", country: base.country, city: base.city, addressEn: "S", addressAr: "ش", locationUrl: "https://maps.example/e04", timezone: base.timezone, phone: base.phone, email: `e04.${tag}.${stamp}@example.com`, licenseNumber: `E04-${tag}-${stamp}`, defaultCurrency: base.defaultCurrency } }).then((c) => c.id);
    const mkUser = (tid: string, tag: string, role: UserRole) => prisma.user.create({ data: { tenantId: tid, email: `e04.${tag}.${stamp}@example.com`, passwordHash: "x", displayName: tag, role } });
    tenantId = await mkTenant("A"); foreignTenant = await mkTenant("B");
    c1 = await mkClinic(tenantId, "c1"); c2 = await mkClinic(tenantId, "c2");
    const doc = await mkUser(tenantId, "dr", UserRole.PHYSICIAN);
    const g = await mkUser(tenantId, "group", UserRole.GROUP_ADMIN), b1 = await mkUser(tenantId, "ca1", UserRole.CLINIC_ADMIN), m1 = await mkUser(tenantId, "bm1", UserRole.BRANCH_MANAGER), f = await mkUser(foreignTenant, "fgroup", UserRole.GROUP_ADMIN);
    await prisma.clinicAdminScope.createMany({ data: [{ tenantId, userId: b1.id, clinicId: c1 }, { tenantId, userId: m1.id, clinicId: c1 }] });
    group = jwt(tenantId, g.id, g.email, UserRole.GROUP_ADMIN); branch1 = jwt(tenantId, b1.id, b1.email, UserRole.CLINIC_ADMIN); manager1 = jwt(tenantId, m1.id, m1.email, UserRole.BRANCH_MANAGER); foreign = jwt(foreignTenant, f.id, f.email, UserRole.GROUP_ADMIN);
    const patient = await prisma.patient.create({ data: { tenantId, mrn: `E04-${stamp}`, firstNameEn: "Scope", lastNameEn: "Test", gender: "UNKNOWN", phone: "+201055504001" } });
    const mkEnc = (clinicId: string) => prisma.encounter.create({ data: { tenantId, clinicId, patientId: patient.id, clinicianId: doc.id, visitType: "CONSULTATION", status: "DRAFT", visitFeeAmount: 100, visitFeeCurrency: "EGP" } as never }).then((e) => e.id);
    enc1 = await mkEnc(c1); enc2 = await mkEnc(c2);
    inv1 = (await svc.create(tenantId, { encounterId: enc1, lines: [{ purpose: "c1", amountPaid: 10 }] } as never, group)).id;
    inv2 = (await svc.create(tenantId, { encounterId: enc2, lines: [{ purpose: "c2", amountPaid: 20 }] } as never, group)).id;
  });
  after(async () => {
    for (const id of tenants) { await prisma.auditLog.deleteMany({ where: { tenantId: id } }).catch(() => undefined); await prisma.tenant.delete({ where: { id } }).catch(() => undefined); }
    await prisma.$disconnect();
  });

  it("a branch-scoped admin and manager read and list only their own clinic's invoices", async () => {
    for (const u of [branch1, manager1]) {
      assert.equal((await svc.getOne(tenantId, inv1, u)).id, inv1);
      await assert.rejects(() => svc.getOne(tenantId, inv2, u), forbidden, "read of the other clinic's invoice");
      const ids = (await svc.list(tenantId, u, {})).map((i) => i.id);
      assert.ok(ids.includes(inv1) && !ids.includes(inv2), `list ${ids.join(",")}`);
    }
  });

  it("a branch-scoped admin cannot create an invoice for the other clinic's visit; the group admin can", async () => {
    await assert.rejects(() => svc.create(tenantId, { encounterId: enc2, lines: [{ purpose: "x", amountPaid: 1 }] } as never, branch1), forbidden);
    assert.ok((await svc.create(tenantId, { encounterId: enc2, lines: [{ purpose: "ok", amountPaid: 1 }] } as never, group)).id);
    const all = (await svc.list(tenantId, group, {})).map((i) => i.id);
    assert.ok(all.includes(inv1) && all.includes(inv2));
  });

  it("the organisation boundary holds for a group admin of another organisation, and revoking the scope removes access at once", async () => {
    await assert.rejects(() => svc.getOne(foreignTenant, inv1, foreign), forbidden);
    assert.deepEqual((await svc.list(foreignTenant, foreign, {})).map((i) => i.id), []);
    await prisma.clinicAdminScope.deleteMany({ where: { tenantId, userId: branch1.userId } });
    await assert.rejects(() => svc.getOne(tenantId, inv1, branch1), forbidden, "access survived scope removal");
    assert.deepEqual((await svc.list(tenantId, branch1, {})).map((i) => i.id), []);
  });
});
