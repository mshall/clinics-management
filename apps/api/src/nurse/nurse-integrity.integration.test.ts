import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PlanKey, UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { EntitlementsService } from "../entitlements/entitlements.service";
import { buildKit, buildWorld, cleanup, seedVisit, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { DoctorOrderService } from "./doctor-order.service";
import { MedicationAdministrationService } from "./medication-administration.service";
import { ShiftService } from "./shift.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const entitled = { isEntitled: async () => true } as unknown as EntitlementsService;
const code = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? ((r.reason as { getResponse?: () => { code?: string } }).getResponse?.().code ?? String(r.reason)) : "OK");
const geo = { lat: 30.05, lng: 31.33 };
const inDays = (d: number, h = 9) => {
  const t = new Date(Date.now() + d * 86_400_000);
  t.setUTCHours(h, 0, 0, 0);
  return t;
};

describe("Nurse safety integrity under concurrency (integration)", () => {
  let w: World;
  let other: World;
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}i`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
    other = await buildWorld(prisma, `${suffix}j`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await cleanup(prisma, other.tenantId);
    await prisma.$disconnect();
  });

  const shiftService = async () => {
    const kit = await buildKit(prisma);
    return { kit, shifts: new ShiftService(p, kit.flags, entitled, kit.audit) };
  };
  const book = (shifts: ShiftService, nurseId: string, startsAt: Date, durationHours = 8) => shifts.book(w.tenantId, w.admin.jwt, { patientId: w.patient.id, nurseId, startsAt: startsAt.toISOString(), durationHours });

  it("parallel shift bookings for one nurse: exactly one wins", async () => {
    const { shifts } = await shiftService();
    const start = inDays(10);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => book(shifts, w.clinician.row.id, start)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.ok(results.filter((r) => r.status === "rejected").every((r) => code(r) === "NURSE_BUSY"));
    assert.equal(await prisma.shiftBooking.count({ where: { tenantId: w.tenantId, nurseId: w.clinician.row.id } }), 1);
  });

  it("a shift cannot overlap a visit, and a visit cannot be assigned onto a shift", async () => {
    const { shifts, kit } = await shiftService();
    const start = inDays(12);
    await seedVisit(prisma, w, { start, minutes: 60 });
    await assert.rejects(book(shifts, w.clinician.row.id, start), (e: { getResponse: () => { code: string } }) => e.getResponse().code === "NURSE_BUSY");
    const shiftStart = inDays(14);
    await book(shifts, w.other.row.id, shiftStart);
    const { visit } = await seedVisit(prisma, w, { start: shiftStart, minutes: 30 });
    await kit.config.upsertSettings(w.tenantId, w.admin.jwt, w.other.row.id, { acceptsHomeVisits: true, coverageDistrictIds: ["nasr-city"] });
    await assert.rejects(kit.homeVisits.assign(w.tenantId, w.admin.jwt, visit.id, w.other.row.id), (e: { getResponse: () => { message: string } }) => /private-duty shift/.test(e.getResponse().message));
    assert.equal((await prisma.homeVisit.findUniqueOrThrow({ where: { id: visit.id } })).clinicianId, w.clinician.row.id);
  });

  it("unverified nurses, aides and another organisation's staff cannot be booked", async () => {
    const { shifts } = await shiftService();
    const mk = (label: string, profession: "NURSE" | "ASSISTANT") =>
      prisma.user.create({ data: { tenantId: w.tenantId, email: `${label}.${suffix}@example.com`, passwordHash: "x", displayName: label, role: UserRole.PHYSICIAN, profession, ...(profession === "ASSISTANT" ? { supervisorUserId: w.clinician.row.id } : {}) } });
    const unverified = await mk("int-unverified", "NURSE");
    const aide = await mk("int-aide", "ASSISTANT");
    await assert.rejects(book(shifts, unverified.id, inDays(20)), (e: { getResponse: () => { code: string } }) => e.getResponse().code === "CLINICIAN_NOT_VERIFIED");
    await assert.rejects(book(shifts, aide.id, inDays(20)), (e: { getResponse: () => { code: string } }) => e.getResponse().code === "AIDE_NEVER_SENT_ALONE");
    await assert.rejects(book(shifts, other.clinician.row.id, inDays(20)), /not found/);
    assert.equal(await prisma.shiftBooking.count({ where: { tenantId: w.tenantId, nurseId: { in: [unverified.id, aide.id, other.clinician.row.id] } } }), 0);
  });

  it("replayed or parallel check-in and check-out take effect once; handover stays inside the organisation", async () => {
    const { shifts } = await shiftService();
    const s = await book(shifts, w.clinician.row.id, inDays(30));
    const ins = await Promise.allSettled([shifts.checkIn(w.tenantId, w.clinician.jwt, s.id, geo), shifts.checkIn(w.tenantId, w.clinician.jwt, s.id, geo)]);
    assert.equal(ins.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(code(ins.find((r) => r.status === "rejected")!), "SHIFT_STATE");
    await assert.rejects(shifts.checkOut(w.tenantId, w.clinician.jwt, s.id, { ...geo, handoverToNurseId: other.clinician.row.id }), /Handover nurse not found/);
    const outs = await Promise.allSettled([shifts.checkOut(w.tenantId, w.clinician.jwt, s.id, { ...geo, handoverNote: "first" }), shifts.checkOut(w.tenantId, w.clinician.jwt, s.id, { ...geo, handoverNote: "second" })]);
    assert.equal(outs.filter((r) => r.status === "fulfilled").length, 1);
  });

  it("parallel medication administration: one dose is recorded, the rest are refused as duplicates", async () => {
    const audit = new AuditService(p);
    const orders = new DoctorOrderService(p, audit);
    const mar = new MedicationAdministrationService(p, audit);
    const o = await orders.createFromPhoto(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, prescriberName: "Dr Test", orderedOn: "2026-11-19", expiresOn: "2035-01-01", lines: [{ medicineName: "Ceftriaxone 1g", dose: "1g", route: "IM", minIntervalMinutes: 480 }] });
    const input = { patientId: w.patient.id, doctorOrderId: o.id, medicineName: "Ceftriaxone", dose: "1g", route: "IM" };
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => mar.administer(w.tenantId, w.clinician.jwt, input)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.ok(results.filter((r) => r.status === "rejected").every((r) => code(r) === "DUPLICATE_ADMINISTRATION"));
    assert.equal(await prisma.medicationAdministration.count({ where: { tenantId: w.tenantId } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { tenantId: w.tenantId, action: "mar.refused" } }), 5);
  });
});
