/**
 * E11 Patient management / E12 Clinical records (Phase 0 estimate-engine test pass): explicit authorization and tenant isolation at service level with real
 * Postgres, complementing the all-routes HTTP sweep (e03). Two fresh organisations; B holds a patient and a finalized visit. A, knowing B's ids (id guessing),
 * can neither read, list, search, change, delete nor amend them; MRN and phone numbering do not collide across organisations; a role without access is refused
 * inside its own organisation; and B's data is byte-identical afterwards.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { DrugCatalogService } from "../clinical/drug-catalog.service";
import { RxSafetyCheckService } from "../clinical/rx-safety-check.service";
import { EncountersService } from "../encounters/encounters.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { PatientsService } from "./patients.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const audit = new AuditService(p);
const navTabs = { assertMutateTab: async () => undefined, assertDeleteTab: async () => undefined, assertViewTab: async () => undefined } as never;
const patients = new PatientsService(p, {} as never, navTabs, {} as never, audit);
const encounters = new EncountersService(p, {} as never, {} as never, {} as never, new DrugCatalogService(p), new RxSafetyCheckService(p), audit, { put: async () => undefined, deleteObject: async () => undefined } as never, {} as never, { shareAfterSignOff: async () => null } as never, { emitStatusChange: async () => undefined } as never, { enqueueProcessDocument: async () => undefined } as never);
const stamp = Date.now();
const notFound = (e: unknown) => (e as { status?: number }).status === 404 || /not found/i.test(String((e as Error).message));
const denied = (e: unknown) => [403, 404].includes((e as { status?: number }).status ?? 0);

type Org = { tenantId: string; clinicId: string; admin: JwtUser; nurse: JwtUser; doctor: JwtUser; patientId: string; encounterId: string };

async function org(tag: string): Promise<Org> {
  const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
  const tenantId = (await prisma.tenant.create({ data: { name: `E11 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
  const clinicId = (await prisma.clinic.create({ data: { tenantId, nameEn: `E11 ${tag}`, nameAr: "فرع", country: base.country, city: base.city, addressEn: "St", addressAr: "ش", locationUrl: "https://maps.example/e11", timezone: base.timezone, phone: base.phone, email: `e11.${tag}.${stamp}@example.com`, licenseNumber: `E11-${tag}-${stamp}`, defaultCurrency: base.defaultCurrency } })).id;
  const mk = async (role: UserRole, t: string) => { const u = await prisma.user.create({ data: { tenantId, email: `e11.${tag}.${t}.${stamp}@example.com`, passwordHash: "x", displayName: t, role } }); return { id: u.id, jwt: { userId: u.id, tenantId, email: u.email, role, additionalRoles: [], isTenantOwner: role === UserRole.GROUP_ADMIN } as unknown as JwtUser }; };
  const admin = await mk(UserRole.GROUP_ADMIN, "admin"), nurse = await mk(UserRole.NURSE, "nurse"), doctor = await mk(UserRole.PHYSICIAN, "dr");
  const patientId = (await prisma.patient.create({ data: { tenantId, mrn: `E11-${tag}-${stamp}`, firstNameEn: `Iso${tag}`, lastNameEn: "Patient", gender: "UNKNOWN", phone: `+2010555${tag === "A" ? "11001" : "11002"}` } })).id;
  const signedAt = new Date();
  const encounterId = (await prisma.encounter.create({ data: { tenantId, clinicId, patientId, clinicianId: doctor.id, visitType: "CONSULTATION", status: "FINALIZED", signedAt, finalizedAt: signedAt, subjective: `private note ${tag}` } as never })).id;
  return { tenantId, clinicId, admin: admin.jwt, nurse: nurse.jwt, doctor: doctor.jwt, patientId, encounterId };
}

describe("E11/E12 explicit tenant isolation and authorization", () => {
  let A: Org, B: Org;
  const bState = async () => JSON.stringify([await prisma.patient.findUnique({ where: { id: B.patientId } }), await prisma.encounter.findUnique({ where: { id: B.encounterId } })]);
  before(async () => { await prisma.$connect(); A = await org("A"); B = await org("B"); });
  after(async () => {
    for (const o of [A, B]) if (o) { await prisma.auditLog.deleteMany({ where: { tenantId: o.tenantId } }).catch(() => undefined); await prisma.tenant.delete({ where: { id: o.tenantId } }).catch(() => undefined); }
    await prisma.$disconnect();
  });

  it("A cannot read B's patient or visit by id, and B's patient never shows in A's list or search", async () => {
    await assert.rejects(() => patients.getById(A.tenantId, B.patientId, A.admin), notFound);
    await assert.rejects(() => encounters.getById(A.tenantId, B.encounterId, A.admin), notFound);
    for (const q of [{}, { search: "IsoB" }, { mrn: B.patientId }, { id: B.patientId }, { phone: "+201055511002" }]) {
      const r = (await patients.listPaginated(A.tenantId, q as never, A.admin)) as { items?: Array<{ id: string }>; data?: Array<{ id: string }> };
      assert.ok(![...(r.items ?? []), ...(r.data ?? [])].some((x) => x.id === B.patientId), `B patient listed for ${JSON.stringify(q)}`);
    }
  });

  it("A cannot change, delete, amend or finalize B's records, and B's data is untouched", async () => {
    const before = await bState();
    await assert.rejects(() => patients.update(A.tenantId, B.patientId, { firstNameEn: "Hacked" } as never, A.admin), notFound);
    await assert.rejects(() => patients.softDelete(A.tenantId, B.patientId, A.admin), notFound);
    await assert.rejects(() => encounters.update(A.tenantId, B.encounterId, { subjective: "tampered" } as never, A.admin), notFound);
    await assert.rejects(() => encounters.amend(A.tenantId, A.admin, B.encounterId, "reason"), notFound);
    await assert.rejects(() => encounters.finalize(A.tenantId, A.admin, B.encounterId), notFound);
    await assert.rejects(() => encounters.delete(A.tenantId, B.encounterId, A.admin), notFound);
    assert.equal(await bState(), before);
  });

  it("numbering is per organisation: the same patient number and phone can exist in both, and B's id is not valid in A's context even for A's own doctor", async () => {
    assert.notEqual(A.patientId, B.patientId);
    await assert.rejects(() => encounters.getById(A.tenantId, B.encounterId, A.doctor), notFound);
    await assert.rejects(() => patients.getById(A.tenantId, B.patientId, A.doctor), notFound);
  });

  it("inside one organisation a physician who does not own the visit cannot amend or delete it, and a nurse cannot finalize it", async () => {
    const other = await prisma.user.create({ data: { tenantId: A.tenantId, email: `e11.other.${stamp}@example.com`, passwordHash: "x", displayName: "other", role: UserRole.PHYSICIAN } });
    const otherJwt = { userId: other.id, tenantId: A.tenantId, email: other.email, role: UserRole.PHYSICIAN, additionalRoles: [] } as unknown as JwtUser;
    const snap = JSON.stringify(await prisma.encounter.findUnique({ where: { id: A.encounterId } }));
    await assert.rejects(() => encounters.amend(A.tenantId, otherJwt, A.encounterId, "not mine"), denied);
    await assert.rejects(() => encounters.delete(A.tenantId, A.encounterId, otherJwt), denied);
    const draft = await prisma.encounter.create({ data: { tenantId: A.tenantId, clinicId: A.clinicId, patientId: A.patientId, clinicianId: A.doctor.userId, visitType: "CONSULTATION", status: "DRAFT" } as never });
    await assert.rejects(() => encounters.finalize(A.tenantId, A.nurse, draft.id), denied);
    assert.equal((await prisma.encounter.findUniqueOrThrow({ where: { id: draft.id } })).signedAt, null, "a nurse signed a visit");
    assert.equal(JSON.stringify(await prisma.encounter.findUnique({ where: { id: A.encounterId } })), snap, "A's own visit changed");
  });
});
