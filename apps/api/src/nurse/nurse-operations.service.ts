import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { HomeVisitState, OrganizationEdition } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { isHomeVisitDispatcher } from "../home-visits/home-visit-config.service";
import { PrismaService } from "../prisma/prisma.service";
import { clinicDay, clinicDayZone } from "../scheduling/clinic-day.contract";
import { getOperatingSettings } from "../org-settings/operating-settings.contract";

const LIMIT = 500;
const DAY_MS = 86_400_000;
/** A planned start this far in the past with nobody on the way is shown as late. */
const OVER: HomeVisitState[] = [HomeVisitState.FINISHED, HomeVisitState.CANCELLED, HomeVisitState.NO_SHOW, HomeVisitState.ABORTED_UNSAFE];
const NOT_STARTED: HomeVisitState[] = [HomeVisitState.REQUESTED, HomeVisitState.CONFIRMED];

/**
 * V4.3 §65 — one day of a nursing organisation's operations for the dispatcher. Read-only, built from the source records; ids, times and states only
 * (no patient names or addresses). "Today" is the organisation's calendar day.
 */
@Injectable()
export class NurseOperationsService {
  constructor(private readonly prisma: PrismaService) {}

  async day(tenantId: string, user: JwtUser, q: { date?: string } = {}, now = new Date()) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { edition: true } });
    if (tenant?.edition !== OrganizationEdition.NURSE) throw new NotFoundException();
    if (!isHomeVisitDispatcher(user)) throw new ForbiddenException({ code: "DISPATCHER_REQUIRED", message: "Only a dispatcher or manager sees the operations day" });
    if (q.date && !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new BadRequestException("date must be YYYY-MM-DD");
    const zone = await clinicDayZone(this.prisma, tenantId);
    const { start, end, date } = clinicDay(zone, q.date ?? now);
    const settings = await getOperatingSettings(this.prisma, tenantId);

    const incidentWhere = { tenantId, category: { not: null }, status: { not: "CLOSED" } };
    const alertWhere = { tenantId, resolvedAt: null };
    const expiringWhere = { tenantId, nextReverifyAt: { not: null, lte: new Date(now.getTime() + settings.credentialWarningDays * DAY_MS) } };
    const [visits, shifts, incidents, incidentTotal, alerts, alertTotal, expiring] = await Promise.all([
      this.prisma.homeVisit.findMany({
        where: { tenantId, plannedStartsAt: { gte: start, lt: end } },
        orderBy: { plannedStartsAt: "asc" },
        take: LIMIT + 1,
        select: { id: true, appointmentId: true, clinicianId: true, state: true, plannedStartsAt: true, plannedEndsAt: true },
      }),
      this.prisma.shiftBooking.findMany({
        where: { tenantId, status: { not: "CANCELLED" }, startsAt: { lt: end }, endsAt: { gt: start } },
        orderBy: { startsAt: "asc" },
        take: LIMIT,
        select: { id: true, nurseId: true, status: true, startsAt: true, endsAt: true, checkInAt: true },
      }),
      this.prisma.clinicalIncident.findMany({ where: incidentWhere, orderBy: { createdAt: "asc" }, take: LIMIT, select: { id: true, severity: true, status: true, createdAt: true } }),
      this.prisma.clinicalIncident.count({ where: incidentWhere }),
      this.prisma.homeSafetyAlert.findMany({ where: alertWhere, orderBy: { raisedAt: "asc" }, take: LIMIT, select: { id: true, visitId: true, kind: true, raisedAt: true, acknowledgedAt: true } }),
      this.prisma.homeSafetyAlert.count({ where: alertWhere }),
      this.prisma.clinicianVerification.findMany({ where: expiringWhere, orderBy: { nextReverifyAt: "asc" }, take: LIMIT, select: { userId: true, status: true, nextReverifyAt: true } }),
    ]);
    const truncated = visits.length > LIMIT;
    const items = visits.slice(0, LIMIT);

    const finished = items.filter((v) => v.state === HomeVisitState.FINISHED);
    const signed = new Set(
      (await this.prisma.visitRecord.findMany({ where: { tenantId, appointmentId: { in: finished.map((v) => v.appointmentId) }, signedAt: { not: null } }, select: { appointmentId: true } })).map((r) => r.appointmentId),
    );
    const lateBefore = new Date(now.getTime() - settings.lateVisitMinutes * 60_000);
    const ref = (v: (typeof items)[number]) => v.id;
    const conflicts = items.flatMap((v) => {
      if (!v.clinicianId || OVER.includes(v.state)) return [];
      return shifts
        .filter((s) => s.nurseId === v.clinicianId && s.startsAt < v.plannedEndsAt && s.endsAt > v.plannedStartsAt)
        .map((s) => ({ visitId: v.id, shiftId: s.id, clinicianId: v.clinicianId! }));
    });

    return {
      date,
      timeZone: zone,
      asOf: now.toISOString(),
      /** True when the day has more visits than are listed. */
      truncated,
      visits: items.map((v) => ({ id: v.id, clinicianId: v.clinicianId, state: v.state, plannedStartsAt: v.plannedStartsAt.toISOString(), plannedEndsAt: v.plannedEndsAt.toISOString() })),
      unassigned: items.filter((v) => !v.clinicianId && !OVER.includes(v.state)).map(ref),
      late: items.filter((v) => NOT_STARTED.includes(v.state) && v.plannedStartsAt < lateBefore).map(ref),
      missed: items.filter((v) => v.state === HomeVisitState.NO_SHOW).map(ref),
      unsignedRecords: finished.filter((v) => !signed.has(v.appointmentId)).map(ref),
      conflicts,
      shifts: shifts.map((s) => ({ id: s.id, nurseId: s.nurseId, status: s.status, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), checkedInAt: s.checkInAt?.toISOString() ?? null })),
      openIncidents: { total: incidentTotal, items: incidents.map((i) => ({ ...i, createdAt: i.createdAt.toISOString() })) },
      openSafetyAlerts: { total: alertTotal, items: alerts.map((a) => ({ id: a.id, visitId: a.visitId, kind: a.kind, raisedAt: a.raisedAt.toISOString(), acknowledged: Boolean(a.acknowledgedAt) })) },
      credentialsExpiring: expiring.map((c) => ({ userId: c.userId, status: c.status, reverifyBy: c.nextReverifyAt!.toISOString() })),
    };
  }
}
