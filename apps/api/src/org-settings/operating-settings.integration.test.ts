import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AuditService } from "../audit/audit.service";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { getOperatingSettings, operatingDefaults } from "./operating-settings.contract";
import { OperatingSettingsController } from "./operating-settings.controller";
import { assertPatientProfileComplete } from "../patients/patient-profile.guard";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const api = new OperatingSettingsController(p, new AuditService(p));
const status = (e: unknown) => (e as { getStatus: () => number }).getStatus();

describe("organisation operating settings (integration)", () => {
  let w: World;
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${`${Date.now()}`.slice(-9)}os`);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("can require date of birth and sex before a clinical action, never for an emergency chart", async () => {
    const check = () => assertPatientProfileComplete(prisma, w.tenantId, w.patient.id);
    await prisma.patient.update({ where: { id: w.patient.id }, data: { dob: null, profileComplete: true, isEmergency: false } });
    await check();
    await api.save(w.admin.jwt, { settings: { clinicalActionsRequireDateOfBirthAndSex: true } });
    await assert.rejects(check(), (e) => status(e) === 400);
    await prisma.patient.update({ where: { id: w.patient.id }, data: { isEmergency: true } });
    await check();
    await prisma.orgOperatingSettings.delete({ where: { tenantId: w.tenantId } });
  });

  it("starts at the defaults, keeps other values on a partial change, and refuses what is not allowed", async () => {
    assert.deepEqual((await api.read(w.admin.jwt)).settings, operatingDefaults());
    await api.save(w.admin.jwt, { settings: { claimOverdueDays: 45 } });
    await api.save(w.admin.jwt, { settings: { maxWeeklyShiftHours: 48 } });
    const now = await getOperatingSettings(prisma, w.tenantId);
    assert.equal(now.claimOverdueDays, 45);
    assert.equal(now.maxWeeklyShiftHours, 48);
    assert.equal(now.refundSecondApproverAlways, false);
    for (const settings of [{ claimOverdueDays: 0 }, { lateVisitMinutes: 1.5 }, { refundSecondApproverAlways: "yes" }, { somethingElse: 1 }, {}]) {
      await assert.rejects(api.save(w.admin.jwt, { settings }), (e) => status(e) === 400, JSON.stringify(settings));
    }
    await assert.rejects(api.read(w.clinician.jwt), (e) => status(e) === 403);
    await assert.rejects(api.save(w.clinician.jwt, { settings: { claimOverdueDays: 10 } }), (e) => status(e) === 403);
  });
});
