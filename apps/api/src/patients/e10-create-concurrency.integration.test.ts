/**
 * E10 Patient identity (Phase 0 estimate-engine test pass): registration under concurrency, real Postgres, real PatientsService. 6 parallel registrations of
 * the same person (same phone) create one patient and the rest are told the phone is in use; 10 parallel registrations of different people get 10 distinct
 * medical record numbers; the same phone in another organisation is a different patient.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { PatientsService } from "./patients.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const navTabs = { assertMutateTab: async () => undefined, assertViewTab: async () => undefined } as never;
const patients = new PatientsService(p, {} as never, navTabs, {} as never, new AuditService(p));
const stamp = Date.now();

describe("E10 patient registration under concurrency", () => {
  const tenants: string[] = [];
  let A = { t: "", desk: null as unknown as JwtUser }, B = { t: "", desk: null as unknown as JwtUser };
  const org = async (tag: string) => {
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    const t = (await prisma.tenant.create({ data: { name: `E10 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id; tenants.push(t);
    const u = await prisma.user.create({ data: { tenantId: t, email: `e10.${tag}.${stamp}@example.com`, passwordHash: "x", displayName: "desk", role: UserRole.RECEPTIONIST } });
    return { t, desk: { userId: u.id, tenantId: t, email: u.email, role: UserRole.RECEPTIONIST, additionalRoles: [] } as unknown as JwtUser };
  };
  const dto = (phone: string, n: string) => ({ firstNameEn: `Reg${n}`, lastNameEn: "Person", firstNameAr: "اسم", lastNameAr: "عائلة", gender: "M", phone, acquisitionChannel: "WEBSITE_GOOGLE" }) as never;
  before(async () => { await prisma.$connect(); A = await org("A"); B = await org("B"); });
  after(async () => { for (const id of tenants) { await prisma.auditLog.deleteMany({ where: { tenantId: id } }).catch(() => undefined); } await prisma.$disconnect(); });

  it("6 parallel registrations with one phone create one patient", async () => {
    const r = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => patients.create(A.t, dto("+201066610001", `${i}`), A.desk)));
    const n = await prisma.patient.count({ where: { tenantId: A.t, phone: { contains: "1066610001" } } });
    assert.equal(n, 1, `${n} patients for one phone; ${r.filter((x) => x.status === "fulfilled").length} accepted`);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  });

  it("10 parallel registrations of different people get 10 distinct record numbers", async () => {
    const r = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => patients.create(A.t, dto(`+2010666200${String(i).padStart(2, "0")}`, `m${i}`), A.desk)));
    assert.equal(r.filter((x) => x.status === "rejected").length, 0, r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason?.message).slice(0, 80)).join(" | "));
    const mrns = (await prisma.patient.findMany({ where: { tenantId: A.t, phone: { contains: "106662" } }, select: { mrn: true } })).map((x) => x.mrn);
    assert.equal(new Set(mrns).size, 10);
  });

  it("the same phone in another organisation is a different patient, invisible to A", async () => {
    const b = await patients.create(B.t, dto("+201066610001", "b"), B.desk);
    await assert.rejects(() => patients.getById(A.t, b.id, A.desk));
    assert.equal(await prisma.patient.count({ where: { tenantId: B.t } }), 1);
  });
});
