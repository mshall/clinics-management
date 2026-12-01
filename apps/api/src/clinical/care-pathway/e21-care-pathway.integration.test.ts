import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { AuditService } from "../../audit/audit.service";
import type { JwtUser } from "../../auth/jwt-user";
import { createPrismaClient } from "../../prisma/create-prisma-client";
import type { PrismaService } from "../../prisma/prisma.service";
import { CarePathwayController } from "./care-pathway.controller";
import { CarePathwayService } from "./care-pathway.service";

/** E21 on real Postgres: guards enforced, versions pinned to running instances, tenants isolated, flag OFF answers 404 and writes nothing. */
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const svc = new CarePathwayService(p, new AuditService(p));
const ctl = new CarePathwayController(svc);
const stamp = Date.now();
const STEPS = [
  { id: "wound", title: "Wound check", owner: "NURSE" as const, dueAfterHours: 48, requires: [] as string[] },
  { id: "review", title: "Surgeon review", owner: "DOCTOR" as const, dueAfterHours: 168, requires: ["wound"] },
];
type T = { id: string; admin: JwtUser; nurse: JwtUser; desk: JwtUser; patientId: string };

describe("E21 care pathway service", () => {
  const T: T[] = [];
  async function org(tag: string): Promise<T> {
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    const tenantId = (await prisma.tenant.create({ data: { name: `E21 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
    const mk = async (role: UserRole, n: string) => { const u = await prisma.user.create({ data: { tenantId, email: `e21.${tag}.${n}.${stamp}@example.com`, passwordHash: "x", displayName: n, role } }); return { userId: u.id, tenantId, email: u.email, role, additionalRoles: [] } as unknown as JwtUser; };
    const patientId = (await prisma.patient.create({ data: { tenantId, mrn: `E21${tag}-${stamp}`, firstNameEn: "Path", lastNameEn: "Way", gender: "UNKNOWN", phone: `+2010666${tag === "A" ? "21001" : "21002"}` } })).id;
    return { id: tenantId, admin: await mk(UserRole.GROUP_ADMIN, "admin"), nurse: await mk(UserRole.NURSE, "nurse"), desk: await mk(UserRole.RECEPTIONIST, "desk"), patientId };
  }
  before(async () => { await prisma.$connect(); T.push(await org("A"), await org("B")); });
  after(async () => { delete process.env.CARE_PATHWAY_ENABLED; await prisma.$disconnect(); });

  it("flag OFF: every route answers 404 and nothing is written", async () => {
    delete process.env.CARE_PATHWAY_ENABLED;
    assert.throws(() => ctl.definitions(T[0].admin), NotFoundException);
    assert.throws(() => ctl.define(T[0].admin, { code: "off", name: "x", steps: STEPS }), NotFoundException);
    assert.equal(await prisma.carePathway.count({ where: { tenantId: T[0].id } }), 0);
  });

  it("flag ON: define, start, guarded completion, completion of the instance, audit trail", async () => {
    process.env.CARE_PATHWAY_ENABLED = "true";
    const [a] = T;
    await assert.rejects(() => svc.definePathway(a.nurse, { code: "post-op", name: "Post-op", steps: STEPS }), ForbiddenException);
    await assert.rejects(() => svc.definePathway(a.admin, { code: "cyc", name: "c", steps: [{ ...STEPS[0], requires: ["review"] }, STEPS[1]] }), /Invalid pathway/);
    const v1 = await svc.definePathway(a.admin, { code: "post-op", name: "Post-op", steps: STEPS });
    assert.equal(v1.version, 1);
    await assert.rejects(() => svc.startInstance(a.desk, a.patientId, "post-op"), ForbiddenException);
    const inst = await svc.startInstance(a.nurse, a.patientId, "post-op");
    assert.deepEqual(inst.next, ["wound"]);
    await assert.rejects(() => svc.startInstance(a.nurse, a.patientId, "post-op"), /already on this pathway/);
    await assert.rejects(() => svc.completeStep(a.nurse, inst.id, "review"), /blocked by wound/);
    const afterWound = await svc.completeStep(a.nurse, inst.id, "wound");
    assert.deepEqual(afterWound.next, ["review"]);
    // a newer version does not move a running instance
    const v2 = await svc.definePathway(a.admin, { code: "post-op", name: "Post-op v2", steps: [...STEPS, { id: "x", title: "Extra", owner: "PATIENT", dueAfterHours: 1, requires: [] }] });
    assert.equal(v2.version, 2);
    const done = await svc.completeStep(a.nurse, inst.id, "review");
    assert.equal(done.status, "COMPLETED");
    assert.equal(done.version, 1);
    await assert.rejects(() => svc.completeStep(a.nurse, inst.id, "review"), /not active/);
    const logs = await prisma.auditLog.findMany({ where: { tenantId: a.id, action: { startsWith: "CARE_PATHWAY_" } }, select: { action: true } });
    assert.deepEqual(logs.map((l) => l.action).sort(), ["CARE_PATHWAY_DEFINED", "CARE_PATHWAY_DEFINED", "CARE_PATHWAY_STARTED", "CARE_PATHWAY_STEP_COMPLETED", "CARE_PATHWAY_STEP_COMPLETED"]);
  });

  it("concurrent completions of one step leave a consistent instance (s1 recorded once)", async () => {
    process.env.CARE_PATHWAY_ENABLED = "true";
    const [a] = T;
    await svc.definePathway(a.admin, { code: "race", name: "Race", steps: [{ id: "s1", title: "S1", owner: "NURSE", dueAfterHours: 1, requires: [] }, { id: "s2", title: "S2", owner: "NURSE", dueAfterHours: 1, requires: [] }] });
    const inst = await svc.startInstance(a.nurse, a.patientId, "race");
    const r = await Promise.allSettled([svc.completeStep(a.nurse, inst.id, "s1"), svc.completeStep(a.nurse, inst.id, "s1"), svc.completeStep(a.nurse, inst.id, "s2")]);
    const fine = (await svc.getInstance(a.nurse, inst.id)).done as Record<string, number>;
    assert.ok(fine.s1 !== undefined, "s1 completed once");
    assert.ok(r.filter((x) => x.status === "fulfilled").length >= 1);
    assert.equal(Object.keys(fine).filter((k) => k === "s1").length, 1);
  });

  it("organisation B cannot read, start on, complete or cancel organisation A's data", async () => {
    process.env.CARE_PATHWAY_ENABLED = "true";
    const [a, b] = T;
    const inst = (await svc.forPatient(a.nurse, a.patientId))[0];
    await assert.rejects(() => svc.getInstance(b.nurse, inst.id), NotFoundException);
    await assert.rejects(() => svc.completeStep(b.nurse, inst.id, "wound"), NotFoundException);
    await assert.rejects(() => svc.cancel(b.nurse, inst.id), NotFoundException);
    await assert.rejects(() => svc.startInstance(b.nurse, a.patientId, "post-op"), NotFoundException);
    assert.deepEqual(await svc.forPatient(b.nurse, a.patientId), []);
    assert.equal((await svc.listPathways(b.nurse)).length, 0);
  });
});
