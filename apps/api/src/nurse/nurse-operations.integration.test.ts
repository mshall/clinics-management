import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { OrganizationEdition } from "@prisma/client";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { NurseOperationsService } from "./nurse-operations.service";
import { NurseMetricsService } from "./nurse-metrics.service";

const prisma = createPrismaClient();
const svc = new NurseOperationsService(prisma as unknown as PrismaService);
const metrics = new NurseMetricsService(prisma as unknown as PrismaService);
const status = (e: unknown) => (e as { getStatus: () => number }).getStatus();

describe("nurse operations day (integration)", () => {
  let w: World;
  let other: World;
  const now = new Date("2027-03-01T12:00:00Z");
  const at = (h: number) => new Date(Date.UTC(2027, 2, 1, h));
  let late = "";
  let busy = "";

  before(async () => {
    const stamp = `${Date.now()}`.slice(-9);
    w = await buildWorld(prisma, `${stamp}op`);
    other = await buildWorld(prisma, `${stamp}oq`);
    await prisma.tenant.update({ where: { id: w.tenantId }, data: { edition: OrganizationEdition.NURSE } });
    const visit = async (h: number, clinicianId: string | null) => {
      const apt = await prisma.appointment.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, appointmentTypeId: w.homeType.id, startsAt: at(h), endsAt: at(h + 1) } });
      return (await prisma.homeVisit.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, appointmentId: apt.id, patientId: w.patient.id, clinicianId, state: "CONFIRMED", districtId: "cairo-nasr-city", plannedStartsAt: at(h), plannedEndsAt: at(h + 1) } })).id;
    };
    late = await visit(9, null);
    busy = await visit(15, w.clinician.row.id);
    await prisma.shiftBooking.create({ data: { tenantId: w.tenantId, patientId: w.patient.id, nurseId: w.clinician.row.id, startsAt: at(14), endsAt: at(22), durationHours: 8 } });
  });
  after(async () => {
    await prisma.nurseRosterProfile.deleteMany({ where: { tenantId: w.tenantId } });
    await prisma.homeVisit.deleteMany({ where: { tenantId: w.tenantId } });
    await prisma.shiftBooking.deleteMany({ where: { tenantId: w.tenantId } });
    await cleanup(prisma, w.tenantId);
    await cleanup(prisma, other.tenantId);
    await prisma.$disconnect();
  });

  it("lists unassigned, late and shift-conflicting visits of the day", async () => {
    const r = await svc.day(w.tenantId, w.admin.jwt, { date: "2027-03-01" }, now);
    assert.equal(r.visits.length, 2);
    assert.deepEqual(r.unassigned, [late]);
    assert.deepEqual(r.late, [late]);
    assert.deepEqual(r.conflicts.map((c) => c.visitId), [busy]);
    assert.equal(r.shifts.length, 1);
    assert.deepEqual(r.missed, []);
    assert.equal(JSON.stringify(r).includes(w.patient.id), false, "no patient reference leaves this view");
  });

  it("states money only when every input is recorded", async () => {
    await prisma.homeVisit.update({ where: { id: busy }, data: { state: "FINISHED", arrivedAt: at(15), finishedAt: at(16) } });
    const q = { from: "2027-03-01", to: "2027-03-01" };
    const unknown = await metrics.summary(w.tenantId, w.admin.jwt, q);
    assert.equal(unknown.visits.finished, 1);
    assert.equal(unknown.money.visitPayMinor, null, "no pay rate is recorded, so pay is unknown, not zero");
    assert.equal(unknown.money.visitContributionMinor, null);
    await prisma.nurseRosterProfile.create({ data: { tenantId: w.tenantId, userId: w.clinician.row.id, payPerVisit: 100, payPerShiftHour: 10 } });
    const known = await metrics.summary(w.tenantId, w.admin.jwt, q);
    assert.equal(known.money.visitPayMinor, 10_000);
    assert.equal(known.money.shiftPayMinor, 0, "the shift is booked, not completed");
    assert.equal(known.money.visitContributionMinor, known.money.visitRevenueMinor! - 10_000);
    assert.equal(known.staff[0]!.busiestWeekHours, 9);
    await assert.rejects(metrics.summary(w.tenantId, w.clinician.jwt, q), (e) => status(e) === 403);
    await assert.rejects(metrics.summary(w.tenantId, w.admin.jwt, { from: "2027-01-01", to: "2027-12-31" }), (e) => status(e) === 400);
  });

  it("is for nursing organisations and their dispatchers only", async () => {
    await assert.rejects(svc.day(other.tenantId, other.admin.jwt), (e) => status(e) === 404);
    await assert.rejects(svc.day(w.tenantId, w.clinician.jwt), (e) => status(e) === 403);
    await assert.rejects(svc.day(w.tenantId, w.admin.jwt, { date: "tomorrow" }), (e) => status(e) === 400);
  });
});
