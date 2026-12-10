import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole, type PrismaClient } from "@prisma/client";
import { AdminDataExplorerService } from "../admin/data-explorer/admin-data-explorer.service";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { PatientsService } from "../patients/patients.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";

const prisma: PrismaClient = createPrismaClient();
const p = prisma as unknown as PrismaService;
const navTabs = { assertMutateTab: async () => undefined, assertDeleteTab: async () => undefined, assertViewTab: async () => undefined } as never;
const patients = new PatientsService(p, {} as never, navTabs, {} as never, new AuditService(p));
const explorer = new AdminDataExplorerService(p, {} as never);

const unmet = (e: unknown) => (e as { getResponse?: () => { code?: string } }).getResponse?.()?.code === "REGISTRATION_POLICY_UNMET";

describe("registration policy on patient update paths", () => {
  let tenantId = "";
  let admin: JwtUser;
  let id = "";
  let legacyId = "";

  before(async () => {
    const base = await prisma.clinic.findFirstOrThrow({ include: { tenant: true } });
    const stamp = Date.now();
    tenantId = (await prisma.tenant.create({ data: { name: `REG ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
    const u = await prisma.user.create({ data: { tenantId, email: `reg.${stamp}@example.com`, passwordHash: "x", displayName: "reg", role: UserRole.GROUP_ADMIN } });
    admin = { userId: u.id, tenantId, email: u.email, role: u.role, additionalRoles: [], isTenantOwner: true } as unknown as JwtUser;
    id = (await prisma.patient.create({ data: { tenantId, mrn: `REG-1-${stamp}`, firstNameEn: "Mona", lastNameEn: "Adel", gender: "F", phone: "+201055500001" } })).id;
    legacyId = (await prisma.patient.create({ data: { tenantId, mrn: `REG-2-${stamp}`, firstNameEn: "Old", lastNameEn: "Chart", gender: "UNKNOWN", phone: "" } })).id;
  });

  after(async () => {
    await prisma.$disconnect();
  });

  it("refuses a profile update that blanks the phone or a name", async () => {
    await assert.rejects(patients.update(tenantId, id, { phone: "      " }, admin), unmet);
    await assert.rejects(patients.update(tenantId, id, { firstNameEn: "   " }, admin), unmet);
    const row = await prisma.patient.findUniqueOrThrow({ where: { id } });
    assert.equal(row.phone, "+201055500001");
    assert.equal(row.firstNameEn, "Mona");
  });

  it("refuses the same edit through the data explorer", async () => {
    await assert.rejects(explorer.patch(admin, "patients", id, { lastNameEn: "" }), unmet);
    await assert.rejects(explorer.patch(admin, "patients", id, { phone: "" }), unmet);
  });

  it("does not block unrelated edits on a chart that never had a phone", async () => {
    await patients.update(tenantId, legacyId, { firstNameEn: "Older" }, admin);
    await explorer.patch(admin, "patients", legacyId, { phone: "", email: "old@example.com" });
    assert.equal((await prisma.patient.findUniqueOrThrow({ where: { id: legacyId } })).firstNameEn, "Older");
  });
});
