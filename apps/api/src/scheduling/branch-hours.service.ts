import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRole } from "../common/effective-roles";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PrismaService } from "../prisma/prisma.service";
import { assertWindow, closedIntervalsForDay, type BranchException } from "./branch-hours";
import { resolveClinicTimezone } from "./clinic-scheduling-timezone";
import { BRANCH_HOURS_FLAG, SlotService } from "./slot.service";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const label = (s: unknown) => (typeof s === "string" ? s.trim().slice(0, 120) : "");

/**
 * CM03 (founder-approved, flag clinic.branch_hours_v2, OFF): branch weekday hours and the exception calendar. Managers only. Saving hours never cancels a
 * booking: `conflicts` lists the existing appointments that now fall in closed time for staff to handle.
 */
/** Public surface of this module for callers in other modules (architecture fitness). */
export { normalizeWeekJson } from "./availability-week-schema";

@Injectable()
export class BranchHoursService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly slots: SlotService, @Optional() private readonly flags?: FeatureFlagsService) {}

  private async gate(tenantId: string, clinicId: string | null, user?: JwtUser) {
    if (this.flags) await requireFeature(this.flags, tenantId, BRANCH_HOURS_FLAG);
    if (user && !(user.isTenantOwner || hasAnyRole(user, [UserRole.CLINIC_ADMIN, UserRole.GROUP_ADMIN, UserRole.BRANCH_MANAGER]))) {
      throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: "Only the practice owner or a manager changes opening hours" });
    }
    if (clinicId && !(await this.prisma.clinic.findFirst({ where: { id: clinicId, tenantId }, select: { id: true } }))) throw new NotFoundException("Clinic not found");
  }

  async get(tenantId: string, clinicId: string) {
    await this.gate(tenantId, clinicId);
    const [hours, exceptions] = await Promise.all([
      this.prisma.clinicOpeningHours.findMany({ where: { tenantId, clinicId }, orderBy: { weekday: "asc" } }),
      this.prisma.clinicCalendarException.findMany({ where: { tenantId, OR: [{ clinicId }, { clinicId: null }] }, orderBy: { startDate: "asc" } }),
    ]);
    const clinic = await this.prisma.clinic.findFirstOrThrow({ where: { id: clinicId, tenantId }, select: { openingTime: true, closingTime: true } });
    return { clinicId, hours, exceptions, legacyHours: { openingTime: clinic.openingTime, closingTime: clinic.closingTime } };
  }

  /** Replaces the branch's weekday rows (1 = Monday ... 7 = Sunday). An omitted weekday is unconstrained. */
  async setHours(tenantId: string, user: JwtUser, clinicId: string, rows: { weekday: number; opensAt?: string; closesAt?: string; closed?: boolean }[]) {
    await this.gate(tenantId, clinicId, user);
    if (!Array.isArray(rows) || rows.length > 7 || new Set(rows.map((r) => r.weekday)).size !== rows.length) throw new BadRequestException("at most one row per weekday");
    const clean = rows.map((r) => {
      if (!Number.isInteger(r.weekday) || r.weekday < 1 || r.weekday > 7) throw new BadRequestException("weekday is 1 (Monday) to 7 (Sunday)");
      if (r.closed) return { weekday: r.weekday, opensAt: "00:00", closesAt: "00:00", closed: true };
      try { assertWindow(r.opensAt ?? "", r.closesAt ?? ""); } catch (e) { throw new BadRequestException(`weekday ${r.weekday}: ${(e as Error).message}`); }
      return { weekday: r.weekday, opensAt: r.opensAt!, closesAt: r.closesAt!, closed: false };
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.clinicOpeningHours.deleteMany({ where: { tenantId, clinicId } });
      if (clean.length) await tx.clinicOpeningHours.createMany({ data: clean.map((r) => ({ tenantId, clinicId, ...r })) });
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId, action: "branch_hours.set", resource: "Clinic", resourceId: clinicId, metadata: { weekdays: clean.length } });
    await this.slots.invalidateClinic(tenantId, clinicId, "BRANCH_HOURS");
    return this.get(tenantId, clinicId);
  }

  async addException(tenantId: string, user: JwtUser, b: { clinicId?: string | null; startDate: string; endDate?: string; kind: string; opensAt?: string; closesAt?: string; label: string }) {
    const clinicId = b.clinicId || null;
    await this.gate(tenantId, clinicId, user);
    const endDate = b.endDate || b.startDate;
    if (!DATE.test(b.startDate ?? "") || !DATE.test(endDate) || endDate < b.startDate) throw new BadRequestException("startDate/endDate are YYYY-MM-DD, end not before start");
    if (DateTime.fromISO(endDate).diff(DateTime.fromISO(b.startDate), "days").days > 62) throw new BadRequestException("an exception covers at most 62 days");
    if (!["CLOSED", "SPECIAL_HOURS"].includes(b.kind)) throw new BadRequestException("kind is CLOSED or SPECIAL_HOURS");
    if (b.kind === "SPECIAL_HOURS") { try { assertWindow(b.opensAt ?? "", b.closesAt ?? ""); } catch (e) { throw new BadRequestException((e as Error).message); } }
    const name = label(b.label);
    if (!name) throw new BadRequestException("a label is required (for example the holiday's name)");
    const row = await this.prisma.clinicCalendarException.create({ data: { tenantId, clinicId, startDate: b.startDate, endDate, kind: b.kind, opensAt: b.kind === "SPECIAL_HOURS" ? b.opensAt! : null, closesAt: b.kind === "SPECIAL_HOURS" ? b.closesAt! : null, label: name, createdById: user.userId } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId, action: "branch_hours.exception_added", resource: "ClinicCalendarException", resourceId: row.id, metadata: { kind: b.kind, days: DateTime.fromISO(endDate).diff(DateTime.fromISO(b.startDate), "days").days + 1 } });
    for (const c of clinicId ? [clinicId] : (await this.prisma.clinic.findMany({ where: { tenantId }, select: { id: true } })).map((x) => x.id)) await this.slots.invalidateClinic(tenantId, c, "BRANCH_EXCEPTION");
    return row;
  }

  async removeException(tenantId: string, user: JwtUser, id: string) {
    await this.gate(tenantId, null, user);
    const row = await this.prisma.clinicCalendarException.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException("Exception not found");
    await this.prisma.clinicCalendarException.delete({ where: { id } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: row.clinicId, action: "branch_hours.exception_removed", resource: "ClinicCalendarException", resourceId: id, metadata: { kind: row.kind } });
    for (const c of row.clinicId ? [row.clinicId] : (await this.prisma.clinic.findMany({ where: { tenantId }, select: { id: true } })).map((x) => x.id)) await this.slots.invalidateClinic(tenantId, c, "BRANCH_EXCEPTION");
    return { removed: true };
  }

  /** Booked appointments of the next `days` that now fall in closed time: listed for staff, never cancelled automatically. */
  async conflicts(tenantId: string, clinicId: string, days = 60) {
    await this.gate(tenantId, clinicId);
    const tz = await resolveClinicTimezone(this.prisma, tenantId, clinicId);
    const from = new Date(), to = new Date(Date.now() + Math.min(Math.max(days, 1), 180) * 86_400_000);
    const [hours, exceptions, appts] = await Promise.all([
      this.prisma.clinicOpeningHours.findMany({ where: { tenantId, clinicId } }),
      this.prisma.clinicCalendarException.findMany({ where: { tenantId, OR: [{ clinicId }, { clinicId: null }] } }),
      this.prisma.appointment.findMany({ where: { tenantId, clinicId, startsAt: { gte: from, lt: to }, status: { in: ["SCHEDULED", "CONFIRMED"] } }, select: { id: true, startsAt: true, endsAt: true, clinicianId: true }, orderBy: { startsAt: "asc" } }),
    ]);
    const items = appts.filter((a) => {
      const d = DateTime.fromJSDate(a.startsAt, { zone: tz }).toISODate()!;
      return closedIntervalsForDay(d, tz, hours, exceptions as BranchException[]).some((c) => a.startsAt < c.end && (a.endsAt ?? new Date(a.startsAt.getTime() + 15 * 60_000)) > c.start);
    });
    return { items: items.map((a) => ({ appointmentId: a.id, startsAt: a.startsAt, endsAt: a.endsAt, clinicianId: a.clinicianId })) };
  }
}
