import assert from "node:assert/strict";
import { test } from "node:test";
import { ConflictException } from "@nestjs/common";
import { PublicAppointmentRescheduleController } from "../messaging/public-appointment-reschedule.controller";
import { SchedulingService } from "../scheduling/scheduling.service";

const busy = { enabled: () => true, reserve: async () => { throw new ConflictException({ code: "CLINICIAN_BUSY_ELSEWHERE" }); } };
const noWrite = { $transaction: async () => assert.fail("nothing may be written for a busy clinician") };

test("a recurring series is refused before anything is written", async () => {
  const svc = new SchedulingService(noWrite as never, {} as never, {} as never, undefined, busy as never);
  await assert.rejects(svc.createSeries("t1", { clinicId: "c", patientId: "p", clinicianId: "d", label: "x", totalSessions: 3, startsOn: "2027-01-05T09:00:00Z" }), /Conflict|CLINICIAN_BUSY/);
});

test("the public reschedule page says only that the time is gone", async () => {
  const prisma = { ...noWrite, appointment: { findFirst: async () => ({ id: "a1", clinicianId: "d", status: "SCHEDULED", startsAt: new Date(), endsAt: null }) } };
  const ctl = new PublicAppointmentRescheduleController({ resolveAppointmentId: async () => ({ tenantId: "t1", appointmentId: "a1" }) } as never, prisma as never, busy as never);
  await assert.rejects(ctl.apply("tok", { startsAt: "2027-01-05T09:00:00Z" }), (e: ConflictException) => (e.getResponse() as { code: string }).code === "SLOT_TAKEN");
});
