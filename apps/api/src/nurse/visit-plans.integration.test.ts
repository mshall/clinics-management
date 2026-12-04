import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PlanKey } from "@prisma/client";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { MarketplacePatientIntakeService } from "../marketplace/marketplace-patient-intake.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import type { PrismaService } from "../prisma/prisma.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { emptyAvailabilityWeek } from "../scheduling/availability-week-schema";
import { SlotService } from "../scheduling/slot.service";
import { CarePlanRequestService } from "./care-plan-request.service";
import { CarePlanService } from "./care-plan.service";
import { VisitPlanService } from "./visit-plan.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const Z = "Africa/Cairo";
const code = (e: unknown) => (e as { getResponse: () => { code: string } }).getResponse().code;
const address = { district: "nasr-city", line1: "9 Plan St", flat: "3" };
// plans start next Saturday at least 3 weeks out, so every window is inside the clinician's calendar and the first 7-day block starts on a Saturday
const start = DateTime.now().setZone(Z).plus({ days: 21 }).startOf("week").plus({ days: 5 }).toISODate()!;

async function services(kitArg: Awaited<ReturnType<typeof buildKit>>) {
  const outbox = new OutboxEventService(p);
  const plans = new CarePlanService(p, kitArg.flags, new SlotService(p, outbox), kitArg.booking, kitArg.appointments as never, outbox, new AuditService(p));
  const visit = new VisitPlanService(p, kitArg.flags, new SlotService(p, outbox), kitArg.booking, kitArg.appointments as never, plans, outbox, new AuditService(p));
  return { plans, visit, requests: new CarePlanRequestService(p, kitArg.flags, new AuditService(p), new MarketplacePatientIntakeService(p), plans, visit) };
}
async function openCalendar(w: World, typeIds: string[]) {
  const week = emptyAvailabilityWeek();
  for (const d of Object.values(week.days)) d.slots.push({ start: "09:00", end: "17:00" });
  await prisma.clinicianAvailabilityTemplate.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, clinicianId: w.clinician.row.id, weekJson: week } });
  for (const id of typeIds) await prisma.appointmentType.update({ where: { id }, data: { depositAmount: 100, minNoticeMinutes: 0, maxDaysAhead: 120 } });
  await prisma.clinicianHomeSettings.create({ data: { tenantId: w.tenantId, clinicianId: w.clinician.row.id, acceptsHomeVisits: true, coverageDistrictIds: ["nasr-city"] } }).catch(() => undefined);
}

describe("Visit plans: nurse (home) and physiotherapy (clinic), from the clinician's availability (integration)", () => {
  let nurse: World, physio: World;
  let svc: Awaited<ReturnType<typeof services>>;
  let physioSvc: Awaited<ReturnType<typeof services>>;
  let physioOff: Awaited<ReturnType<typeof services>>;
  let clinicType: { id: string };

  before(async () => {
    await prisma.$connect();
    nurse = await buildWorld(prisma, `${suffix}n`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_PRO });
    physio = await buildWorld(prisma, `${suffix}p`, { edition: "CLINIC" });
    clinicType = await prisma.appointmentType.create({ data: { tenantId: physio.tenantId, clinicId: physio.clinicId, nameEn: "Physio session", nameAr: "جلسة علاج طبيعي", durationMinutes: 45, feeAmount: 400, serviceLocation: "IN_CLINIC", marketplaceBookable: true } });
    await openCalendar(nurse, [nurse.homeType.id]);
    await openCalendar(physio, [physio.homeType.id, clinicType.id]);
    svc = await services(await buildKit(prisma));
    physioSvc = await services(await buildKit(prisma));
    physioOff = await services(await buildKit(prisma, snapshotFor({ gates: { "clinic.session_plans": false } })));
  });
  after(async () => {
    await cleanup(prisma, nurse.tenantId);
    await cleanup(prisma, physio.tenantId);
    await prisma.$disconnect();
  });

  const nurseTarget = () => ({ clinicId: nurse.clinicId, clinicianId: nurse.clinician.row.id, typeId: nurse.homeType.id });

  it("availability: every day of the window with the nurse's free times, and a suggestion that fits the plan (2 weeks x 3 visits)", async () => {
    const a = await svc.visit.availability(nurse.tenantId, { ...nurseTarget(), plan: { kind: "WEEKS", startDate: start, weeks: 2, visitsPerWeek: 3, timeOfDay: "10:00" } });
    assert.equal(a.location, "HOME"); assert.equal(a.days.length, 14); assert.equal(a.suggestion.length, 6); assert.equal(a.shortfall, 0);
    const free = new Set(a.days.flatMap((d) => d.slots.map((s) => s.startsAt)));
    assert.ok(a.suggestion.every((s) => free.has(s)), "every suggested time is a free time in the calendar");
    assert.ok(a.suggestion.every((s) => DateTime.fromISO(s, { zone: Z }).toFormat("HH:mm") === "10:00"));
  });

  it("books the picked times as real home visits; a second booking of the same times gets 409 PLAN_TIMES_TAKEN and keeps nothing; a wrong count is 400", async () => {
    const plan = { kind: "WEEKS" as const, startDate: start, weeks: 1, visitsPerWeek: 2 };
    const a = await svc.visit.availability(nurse.tenantId, { ...nurseTarget(), plan });
    const booked = await svc.visit.book(nurse.tenantId, nurse.admin.jwt, { ...nurseTarget(), patientId: nurse.patient.id, plan, starts: a.suggestion, visitAddress: address });
    assert.equal(booked.planKind, "WEEKS"); assert.equal(booked.location, "HOME"); assert.equal(booked.visitsTotal, 2);
    assert.deepEqual(booked.visits.map((v) => v.startsAt), a.suggestion.map((s) => new Date(s).toISOString()));
    assert.equal(await prisma.homeVisit.count({ where: { tenantId: nurse.tenantId, appointmentId: { in: booked.visits.map((v) => v.appointmentId) } } }), 2, "home visits with all their safeguards");
    const plans = await prisma.carePlan.count({ where: { tenantId: nurse.tenantId } });
    await assert.rejects(svc.visit.book(nurse.tenantId, nurse.admin.jwt, { ...nurseTarget(), patientId: nurse.patient.id, plan, starts: a.suggestion, visitAddress: address }), (e) => code(e) === "PLAN_TIMES_TAKEN");
    assert.equal(await prisma.carePlan.count({ where: { tenantId: nurse.tenantId } }), plans, "nothing kept");
    await assert.rejects(svc.visit.book(nurse.tenantId, nurse.admin.jwt, { ...nurseTarget(), patientId: nurse.patient.id, plan, starts: a.suggestion.slice(0, 1), visitAddress: address }), (e) => code(e) === "PLAN_SELECTION_COUNT");
  });

  it("physiotherapy at the clinic: a number of sessions (4, at most 2 a week) on picked dates, no address needed; refused while clinic.session_plans is off", async () => {
    const t = { clinicId: physio.clinicId, clinicianId: physio.clinician.row.id, typeId: clinicType.id };
    const plan = { kind: "SESSIONS" as const, startDate: start, sessions: 4, visitsPerWeek: 2 };
    await assert.rejects(physioOff.visit.availability(physio.tenantId, { ...t, plan }), (e) => code(e) === "FEATURE_DISABLED");
    const a = await physioSvc.visit.availability(physio.tenantId, { ...t, plan });
    assert.equal(a.location, "CLINIC"); assert.equal(a.suggestion.length, 4);
    const booked = await physioSvc.visit.book(physio.tenantId, physio.admin.jwt, { ...t, patientId: physio.patient.id, plan, starts: a.suggestion });
    assert.equal(booked.location, "CLINIC"); assert.equal(booked.visitsTotal, 4);
    assert.equal(await prisma.homeVisit.count({ where: { tenantId: physio.tenantId } }), 0, "clinic sessions are not home visits");
    // the same physiotherapist at home, one visit
    const h = { ...t, typeId: physio.homeType.id };
    const one = await physioSvc.visit.availability(physio.tenantId, { ...h, plan: { kind: "ONE_TIME", startDate: start } });
    assert.equal(one.location, "HOME"); assert.equal(one.suggestion.length, 1);
  });

  it("monthly subscription: 4 weeks x 2 visits; renews a week before the period ends on the same weekdays and time, once; stopping the renewal keeps the period", async () => {
    const plan = { kind: "MONTHLY" as const, startDate: start, visitsPerWeek: 2, weekdays: [1, 4], timeOfDay: "15:00" };
    const a = await svc.visit.availability(nurse.tenantId, { ...nurseTarget(), plan });
    assert.equal(a.suggestion.length, 8);
    const sub = await svc.visit.book(nurse.tenantId, nurse.admin.jwt, { ...nurseTarget(), patientId: nurse.patient.id, plan, starts: a.suggestion, visitAddress: address });
    assert.equal(sub.autoRenew, true); assert.equal(sub.periodStart, start); assert.equal(sub.periodEnd, DateTime.fromISO(start).plus({ days: 28 }).toISODate());
    const renewAt = DateTime.fromISO(sub.periodEnd!, { zone: Z }).minus({ days: 3 }).toJSDate();
    const r = await svc.visit.renewDue(renewAt);
    assert.ok(r.renewed >= 1);
    const after1 = await svc.visit.view(nurse.tenantId, sub.id);
    assert.equal(after1.visitsTotal, 16); assert.equal(after1.periodStart, sub.periodEnd); assert.equal(after1.renewalNote, null);
    const next = after1.visits.slice(8).map((v) => DateTime.fromISO(v.startsAt!, { zone: Z }));
    assert.ok(next.every((d) => [1, 4].includes(d.weekday) && d.toFormat("HH:mm") === "15:00"), "same weekdays and time as the patient had");
    await svc.visit.renewDue(renewAt);
    assert.equal((await svc.visit.view(nurse.tenantId, sub.id)).visitsTotal, 16, "a period is renewed once");
    const stopped = await svc.visit.cancelRenewal(nurse.tenantId, nurse.admin.jwt, sub.id);
    assert.equal(stopped.autoRenew, false);
    await svc.visit.renewDue(DateTime.fromISO(after1.periodEnd!, { zone: Z }).minus({ days: 2 }).toJSDate());
    assert.equal((await svc.visit.view(nurse.tenantId, sub.id)).visitsTotal, 16, "no renewal after it was stopped; the booked period stays");
  });

  it("from Kiorex: the request carries the plan and the times the patient picked; accepting books exactly those times", async () => {
    const plan = { kind: "WEEKS" as const, startDate: DateTime.fromISO(start).plus({ days: 35 }).toISODate()!, weeks: 1, visitsPerWeek: 3 };
    const a = await svc.visit.availability(nurse.tenantId, { ...nurseTarget(), plan });
    const ack = await svc.requests.receive(nurse.tenantId, { requestRef: `kx_vp_${suffix}`, clinicId: nurse.clinicId, clinicianId: nurse.clinician.row.id, typeId: nurse.homeType.id, visitAddress: address, patient: { phone: "+201000000321", firstNameEn: "Plan", lastNameEn: "Patient" }, plan, selectedStarts: a.suggestion });
    assert.equal(ack.status, "RECEIVED");
    const inbox = (await svc.requests.list(nurse.tenantId, "RECEIVED")).items.find((x) => x.requestRef === `kx_vp_${suffix}`)!;
    assert.deepEqual(inbox.plan, plan); assert.deepEqual(inbox.selectedStarts, a.suggestion);
    const accepted = await svc.requests.accept(nurse.tenantId, nurse.admin.jwt, inbox.id, {});
    assert.deepEqual(accepted.visits.map((v) => v.startsAt), a.suggestion.map((s) => new Date(s).toISOString()));
    assert.equal(await prisma.outboxEvent.count({ where: { tenantId: nurse.tenantId, aggregateId: accepted.id, type: "CARE_PLAN_CONFIRMED" } }), 1);
  });
});
