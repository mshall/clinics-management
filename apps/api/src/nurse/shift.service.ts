import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { AppointmentStatus, Profession, type Prisma } from "@prisma/client";
import { coarsen } from "@kiorly/field-visit";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { EntitlementsService } from "../entitlements/entitlements.service";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PlanUpgradeRequiredException } from "../entitlements/plan-upgrade-required.exception";
import { dispatchGuard } from "../home-visits/home-visit.service";
import { PrismaService } from "../prisma/prisma.service";
import { isShiftHours } from "./nurse-services";
import { getOperatingSettings } from "../org-settings/operating-settings.contract";
import { DateTime } from "luxon";
import { clinicDayZone } from "../scheduling/clinic-day.contract";

/** KNSH01 — private-duty shifts (8/12/24 h): booking, geostamped check-in/out and the handover note between nurses. */
@Injectable()
export class ShiftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
  ) {}

  async book(tenantId: string, actor: JwtUser, input: { patientId: string; nurseId: string; startsAt: string; durationHours: number }) {
    await requireFeature(this.flags, tenantId, "nurse.private_duty_shifts");
    if (!(await this.entitlements.isEntitled(tenantId, "nurse_private_duty_shifts"))) throw new PlanUpgradeRequiredException("nurse_private_duty_shifts", "NURSE_PRO");
    if (!isShiftHours(input.durationHours)) throw new BadRequestException("durationHours must be 8, 12 or 24");
    const start = new Date(input.startsAt);
    if (Number.isNaN(start.getTime())) throw new BadRequestException("Invalid startsAt");
    const end = new Date(start.getTime() + input.durationHours * 3600_000);
    const [patient, nurse] = await Promise.all([
      this.prisma.patient.findFirst({ where: { id: input.patientId, tenantId, deletedAt: null }, select: { id: true } }),
      this.prisma.user.findFirst({ where: { id: input.nurseId, tenantId, deletedAt: null }, select: { id: true } }),
    ]);
    if (!patient || !nurse) throw new NotFoundException("Patient or nurse not found");
    // A private-duty nurse is alone with the patient: same guard as home dispatch, and aides are never sent alone (KNAG01/04).
    const worker = await this.prisma.user.findFirst({ where: { id: input.nurseId, tenantId }, select: { profession: true } });
    if (worker?.profession === Profession.ASSISTANT) throw new ForbiddenException({ code: "AIDE_NEVER_SENT_ALONE", message: "An aide cannot be booked for a private-duty shift" });
    const guard = await dispatchGuard(this.prisma, tenantId, input.nurseId);
    if (!guard.ok) throw new ForbiddenException({ code: guard.reason, message: "Only a verified clinician can be booked for a private-duty shift" });
    const row = await this.prisma.$transaction(async (tx) => {
      // Same lock key as appointment booking and home-visit assignment, so the checks below cannot race.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`appt-book:${tenantId}:${input.nurseId}`}))`;
      const clash = await tx.shiftBooking.findFirst({ where: { tenantId, nurseId: input.nurseId, status: { in: ["BOOKED", "IN_PROGRESS"] }, startsAt: { lt: end }, endsAt: { gt: start } }, select: { id: true } });
      if (clash) throw new ConflictException({ code: "NURSE_BUSY", message: "The nurse already has a shift at this time" });
      const visit = await tx.appointment.findFirst({ where: { tenantId, clinicianId: input.nurseId, status: { in: [AppointmentStatus.SCHEDULED, AppointmentStatus.CONFIRMED, AppointmentStatus.CHECKED_IN] }, startsAt: { lt: end }, endsAt: { gt: start } }, select: { id: true } });
      if (visit) throw new ConflictException({ code: "NURSE_BUSY", message: "The nurse already has a visit or appointment at this time" });
      const { maxWeeklyShiftHours } = await getOperatingSettings(tx, tenantId);
      if (maxWeeklyShiftHours !== null) {
        const week = DateTime.fromJSDate(start).setZone(await clinicDayZone(this.prisma, tenantId)).startOf("week");
        const booked = await tx.shiftBooking.aggregate({ where: { tenantId, nurseId: input.nurseId, status: { not: "CANCELLED" }, startsAt: { gte: week.toJSDate(), lt: week.plus({ weeks: 1 }).toJSDate() } }, _sum: { durationHours: true } });
        if ((booked._sum.durationHours ?? 0) + input.durationHours > maxWeeklyShiftHours) throw new ConflictException({ code: "WEEKLY_HOURS_EXCEEDED", message: `This would take the clinician over ${maxWeeklyShiftHours} shift hours that week` });
      }
      return tx.shiftBooking.create({ data: { tenantId, patientId: input.patientId, nurseId: input.nurseId, startsAt: start, endsAt: end, durationHours: input.durationHours } });
    });
    await this.audit.recordEvent({ tenantId, actorId: actor.userId, clinicId: null, action: "shift.booked", resource: "ShiftBooking", resourceId: row.id });
    return this.view(row);
  }

  private view(r: { id: string; patientId: string; nurseId: string; startsAt: Date; endsAt: Date; durationHours: number; status: string; checkInAt: Date | null; checkOutAt: Date | null; handoverNote: string | null; handoverToNurseId: string | null }) {
    return { id: r.id, patientId: r.patientId, nurseId: r.nurseId, startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), durationHours: r.durationHours, status: r.status, checkInAt: r.checkInAt?.toISOString() ?? null, checkOutAt: r.checkOutAt?.toISOString() ?? null, handoverNote: r.handoverNote, handoverToNurseId: r.handoverToNurseId };
  }

  private async mine(tenantId: string, nurse: JwtUser, id: string) {
    const s = await this.prisma.shiftBooking.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException("Shift not found");
    if (s.nurseId !== nurse.userId) throw new ForbiddenException("This shift is not assigned to you");
    return s;
  }

  /** Compare-and-set on status: a replayed or concurrent check-in/out cannot overwrite the first one. */
  private async transition(id: string, from: string, data: Prisma.ShiftBookingUpdateManyMutationInput) {
    const moved = await this.prisma.shiftBooking.updateMany({ where: { id, status: from }, data });
    if (!moved.count) throw new ConflictException({ code: "SHIFT_STATE", message: "The shift changed, reload it" });
    return this.prisma.shiftBooking.findUniqueOrThrow({ where: { id } });
  }

  /** Check-in/out carry a coarse geostamp (retention: lat/lng removed after 12 months by the retention job). */
  async checkIn(tenantId: string, nurse: JwtUser, id: string, geo: { lat: number; lng: number }) {
    const s = await this.mine(tenantId, nurse, id);
    if (s.status !== "BOOKED") throw new ConflictException({ code: "SHIFT_STATE", message: `Shift is ${s.status}` });
    const g = coarsen(geo.lat, geo.lng);
    const row = await this.transition(id, "BOOKED", { status: "IN_PROGRESS", checkInAt: new Date(), checkInLat: g.lat, checkInLng: g.lng });
    return this.view(row);
  }

  async checkOut(tenantId: string, nurse: JwtUser, id: string, body: { lat: number; lng: number; handoverNote?: string; handoverToNurseId?: string }) {
    const s = await this.mine(tenantId, nurse, id);
    if (s.status !== "IN_PROGRESS") throw new ConflictException({ code: "SHIFT_STATE", message: `Shift is ${s.status}` });
    const g = coarsen(body.lat, body.lng);
    if (body.handoverToNurseId && !(await this.prisma.user.findFirst({ where: { id: body.handoverToNurseId, tenantId, deletedAt: null }, select: { id: true } }))) throw new NotFoundException("Handover nurse not found");
    const row = await this.transition(id, "IN_PROGRESS", { status: "COMPLETED", checkOutAt: new Date(), checkOutLat: g.lat, checkOutLng: g.lng, handoverNote: body.handoverNote?.slice(0, 4000) ?? null, handoverToNurseId: body.handoverToNurseId ?? null });
    return this.view(row);
  }

  /** The next nurse reads the previous shift's handover note for the same patient. */
  async handoverFor(tenantId: string, nurse: JwtUser, patientId: string) {
    const prev = await this.prisma.shiftBooking.findFirst({ where: { tenantId, patientId, status: "COMPLETED", handoverToNurseId: nurse.userId }, orderBy: { checkOutAt: "desc" } });
    return prev ? { note: prev.handoverNote, fromNurseId: prev.nurseId, at: prev.checkOutAt?.toISOString() ?? null } : { note: null };
  }

  async list(tenantId: string, user: JwtUser, q: { nurseId?: string }) {
    const rows = await this.prisma.shiftBooking.findMany({ where: { tenantId, ...(q.nurseId ? { nurseId: q.nurseId } : {}) }, orderBy: { startsAt: "asc" }, take: 200 });
    const [patients, nurses] = await Promise.all([
      this.prisma.patient.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.patientId))] } }, select: { id: true, firstNameEn: true, lastNameEn: true } }),
      this.prisma.user.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.nurseId))] } }, select: { id: true, displayName: true } }),
    ]);
    const pn = new Map(patients.map((x) => [x.id, `${x.firstNameEn} ${x.lastNameEn}`.trim()]));
    const nn = new Map(nurses.map((x) => [x.id, x.displayName]));
    return { items: rows.map((r) => ({ ...this.view(r), patientName: pn.get(r.patientId) ?? null, nurseName: nn.get(r.nurseId) ?? null })) };
  }
}
