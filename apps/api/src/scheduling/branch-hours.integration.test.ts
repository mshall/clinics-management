/**
 * CM03 slot parity (real Postgres, real slot service): with nothing configured, or with the flag OFF, the slots are byte-identical to today's; branch hours,
 * a holiday and special hours restrict them only when clinic.branch_hours_v2 is ON; a booking that now falls in closed time is listed, never cancelled.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AppointmentStatus } from "@prisma/client";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { emptyAvailabilityWeek } from "./availability-week-schema";
import { BranchHoursService } from "./branch-hours.service";
import { SLOT_CHANNEL } from "./slot-channel";
import { SlotService } from "./slot.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const TZ = "Africa/Cairo";

describe("CM03 branch hours: slot parity and restriction", () => {
  let w: World, typeId = "";
  let on: SlotService, off: SlotService, plain: SlotService, svc: BranchHoursService;
  const monday = DateTime.now().setZone(TZ).plus({ weeks: 1 }).startOf("week"); // next Monday, local
  const range = { from: monday.toUTC().toJSDate(), to: monday.plus({ days: 2 }).toUTC().toJSDate() }; // Monday and Tuesday
  const slots = async (s: SlotService) => (await s.getSlots({ tenantId: w.tenantId, clinicId: w.clinicId, clinicianId: w.clinician.row.id, typeId, ...range, channel: SLOT_CHANNEL.INTERNAL } as never)).slots;
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}bh`);
    await prisma.clinic.update({ where: { id: w.clinicId }, data: { timezone: TZ } }).catch(() => undefined);
    const week = emptyAvailabilityWeek(TZ);
    for (const d of Object.values(week.days)) d.slots.push({ start: "08:00", end: "20:00" });
    await prisma.clinicianAvailabilityTemplate.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, clinicianId: w.clinician.row.id, weekJson: week } });
    typeId = (await prisma.appointmentType.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, nameEn: "Consultation", nameAr: "كشف", durationMinutes: 30, feeAmount: 300, isActive: true, minNoticeMinutes: 0, maxDaysAhead: 60, serviceLocation: "IN_CLINIC" } })).id;
    const outbox = new OutboxEventService(p);
    const onFlags = (await buildKit(prisma, snapshotFor({ gates: { "clinic.branch_hours_v2": true } }))).flags;
    on = new SlotService(p, outbox, onFlags);
    off = new SlotService(p, outbox, (await buildKit(prisma, snapshotFor({ off: ["clinic.branch_hours_v2"] }))).flags);
    plain = new SlotService(p, outbox);
    svc = new BranchHoursService(p, new AuditService(p), on, onFlags);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("parity: flag ON with nothing configured gives byte-identical slots to today's code path", async () => {
    const today = await slots(plain);
    assert.ok(today.length > 20);
    assert.deepEqual(await slots(on), today);
  });

  it("weekday hours, a holiday and special hours restrict the slots only while the flag is ON; flag OFF stays identical to today", async () => {
    const today = await slots(plain);
    await svc.setHours(w.tenantId, w.admin.jwt, w.clinicId, [{ weekday: 1, opensAt: "09:00", closesAt: "17:00" }]);
    const mon = (await slots(on)).filter((s) => DateTime.fromISO(s.startsAt, { zone: TZ }).weekday === 1);
    assert.ok(mon.length > 0);
    for (const s of mon) {
      const t = DateTime.fromISO(s.startsAt, { zone: TZ }), e = DateTime.fromISO(s.endsAt, { zone: TZ });
      assert.ok(t.hour >= 9 && (e.hour < 17 || (e.hour === 17 && e.minute === 0)), `${t.toISO()} inside 09:00-17:00`);
    }
    const tue = (await slots(on)).filter((s) => DateTime.fromISO(s.startsAt, { zone: TZ }).weekday === 2);
    assert.deepEqual(tue, today.filter((s) => DateTime.fromISO(s.startsAt, { zone: TZ }).weekday === 2), "Tuesday has no row: unchanged");
    assert.deepEqual(await slots(off), today, "flag OFF: identical to today even with hours configured");

    await svc.addException(w.tenantId, w.admin.jwt, { clinicId: w.clinicId, startDate: monday.plus({ days: 1 }).toISODate()!, kind: "CLOSED", label: "National holiday" });
    assert.equal((await slots(on)).filter((s) => DateTime.fromISO(s.startsAt, { zone: TZ }).weekday === 2).length, 0, "holiday: no slots");
    await svc.addException(w.tenantId, w.admin.jwt, { startDate: monday.toISODate()!, kind: "SPECIAL_HOURS", opensAt: "10:00", closesAt: "15:00", label: "Ramadan hours" });
    for (const s of (await slots(on)).filter((x) => DateTime.fromISO(x.startsAt, { zone: TZ }).weekday === 1)) {
      const t = DateTime.fromISO(s.startsAt, { zone: TZ });
      assert.ok(t.hour >= 10 && t.hour < 15, `${t.toISO()} inside the special hours`);
    }
  });

  it("managers only, flag OFF refuses; a booking now in closed time is listed and left as it is", async () => {
    assert.equal(await new BranchHoursService(p, new AuditService(p), off, (await buildKit(prisma, snapshotFor({ off: ["clinic.branch_hours_v2"] }))).flags).get(w.tenantId, w.clinicId).then(() => "OK", (e) => e.response?.code ?? e.status), "FEATURE_DISABLED");
    assert.equal(await svc.setHours(w.tenantId, w.clinician.jwt, w.clinicId, []).then(() => "OK", (e) => e.response?.code), "MANAGER_REQUIRED");
    const start = monday.set({ hour: 18 }).toUTC().toJSDate(); // after Monday's 15:00 special-hours close
    const appt = await prisma.appointment.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), status: AppointmentStatus.CONFIRMED, feeAmount: 300 } });
    const c = await svc.conflicts(w.tenantId, w.clinicId, 30);
    assert.ok(c.items.some((x) => x.appointmentId === appt.id));
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status, AppointmentStatus.CONFIRMED, "never cancelled");
  });
});
