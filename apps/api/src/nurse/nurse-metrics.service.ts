import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { HomeVisitState, OrganizationEdition } from "@prisma/client";
import { DateTime } from "luxon";
import type { JwtUser } from "../auth/jwt-user";
import { isHomeVisitManager } from "../home-visits/home-visit-config.service";
import { PrismaService } from "../prisma/prisma.service";
import { clinicDay, clinicDayZone } from "../scheduling/clinic-day.contract";

const MAX_DAYS = 92;
const minor = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const hours = (minutes: number) => Math.round(minutes / 6) / 10;
const between = (a: Date | null, b: Date | null) => (a && b && b > a ? (b.getTime() - a.getTime()) / 60_000 : 0);

/**
 * V4.3 §68 — nursing metrics over a period of the organisation's calendar days. Money is shown only when every input is recorded:
 * a missing pay rate or mixed currencies make the figure `null`, never zero. Travel, consumables, overtime premium and overhead are not recorded,
 * so no profit is stated: `visitContributionMinor` is visit revenue less visit pay only.
 */
@Injectable()
export class NurseMetricsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(tenantId: string, user: JwtUser, q: { from?: string; to?: string }) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { edition: true } });
    if (tenant?.edition !== OrganizationEdition.NURSE) throw new NotFoundException();
    if (!isHomeVisitManager(user)) throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: "Only a manager sees staff cost" });
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!q.from || !q.to || !iso.test(q.from) || !iso.test(q.to) || q.from > q.to) throw new BadRequestException("from and to are required (YYYY-MM-DD, from <= to)");
    if ((Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 >= MAX_DAYS) throw new BadRequestException(`The period cannot be longer than ${MAX_DAYS} days`);
    const zone = await clinicDayZone(this.prisma, tenantId);
    const start = clinicDay(zone, q.from).start;
    const end = clinicDay(zone, q.to).end;

    const [visits, shifts, profiles, clinics] = await Promise.all([
      this.prisma.homeVisit.findMany({
        where: { tenantId, plannedStartsAt: { gte: start, lt: end } },
        select: { appointmentId: true, patientId: true, clinicianId: true, state: true, plannedStartsAt: true, arrivedAt: true, finishedAt: true },
      }),
      this.prisma.shiftBooking.findMany({
        where: { tenantId, status: { not: "CANCELLED" }, startsAt: { gte: start, lt: end } },
        select: { nurseId: true, status: true, startsAt: true, durationHours: true, checkInAt: true, checkOutAt: true },
      }),
      this.prisma.nurseRosterProfile.findMany({ where: { tenantId }, select: { userId: true, payPerVisit: true, payPerShiftHour: true } }),
      this.prisma.clinic.findMany({ where: { tenantId }, select: { defaultCurrency: true } }),
    ]);
    const finished = visits.filter((v) => v.state === HomeVisitState.FINISHED);
    const done = shifts.filter((s) => s.status === "COMPLETED");
    const currencies = [...new Set(clinics.map((c) => c.defaultCurrency))];
    const currency = currencies.length === 1 ? currencies[0]! : null;
    const rate = new Map(profiles.map((p) => [p.userId, p]));

    const ids = [...new Set([...visits.flatMap((v) => (v.clinicianId ? [v.clinicianId] : [])), ...shifts.map((s) => s.nurseId)])];
    const week = (d: Date) => DateTime.fromJSDate(d).setZone(zone).toFormat("kkkk-'W'WW");
    const staff = ids.map((nurseId) => {
      const mine = finished.filter((v) => v.clinicianId === nurseId);
      const myShifts = shifts.filter((s) => s.nurseId === nurseId);
      const myDone = done.filter((s) => s.nurseId === nurseId);
      const shiftHours = myDone.reduce((a, s) => a + s.durationHours, 0);
      const r = rate.get(nurseId);
      const visitPayMinor = !mine.length ? 0 : r?.payPerVisit != null ? mine.length * minor(r.payPerVisit) : null;
      const shiftPayMinor = !shiftHours ? 0 : r?.payPerShiftHour != null ? shiftHours * minor(r.payPerShiftHour) : null;
      const weeks = new Map<string, number>();
      const add = (d: Date, m: number) => weeks.set(week(d), (weeks.get(week(d)) ?? 0) + m);
      for (const v of mine) add(v.plannedStartsAt, between(v.arrivedAt, v.finishedAt));
      for (const s of myShifts) add(s.startsAt, s.durationHours * 60);
      return {
        nurseId,
        visitsFinished: mine.length,
        visitHours: hours(mine.reduce((a, v) => a + between(v.arrivedAt, v.finishedAt), 0)),
        shiftHoursCompleted: shiftHours,
        shiftHoursWorked: hours(myDone.reduce((a, s) => a + between(s.checkInAt, s.checkOutAt), 0)),
        /** Visit time plus booked shift length in the busiest ISO week of the period. */
        busiestWeekHours: weeks.size ? hours(Math.max(...weeks.values())) : 0,
        visitPayMinor,
        shiftPayMinor,
      };
    });
    const total = (pick: (s: (typeof staff)[number]) => number | null) => (!currency || staff.some((s) => pick(s) === null) ? null : staff.reduce((a, s) => a + pick(s)!, 0));
    const visitPayMinor = total((s) => s.visitPayMinor);
    const shiftPayMinor = total((s) => s.shiftPayMinor);
    const fees = await this.prisma.appointment.aggregate({ where: { tenantId, id: { in: finished.map((v) => v.appointmentId) } }, _sum: { feeAmount: true, homeSurchargeAmount: true } });
    const visitRevenueMinor = currency ? minor(fees._sum.feeAmount) + minor(fees._sum.homeSurchargeAmount) : null;

    // Continuity: for patients with two or more finished visits, the share of those visits made by their most frequent nurse.
    const byPatient = new Map<string, string[]>();
    for (const v of finished) if (v.clinicianId) byPatient.set(v.patientId, [...(byPatient.get(v.patientId) ?? []), v.clinicianId]);
    const recurring = [...byPatient.values()].filter((n) => n.length > 1);
    const kept = recurring.reduce((a, n) => a + Math.max(...[...new Set(n)].map((id) => n.filter((x) => x === id).length)), 0);
    const seen = recurring.reduce((a, n) => a + n.length, 0);

    return {
      from: q.from,
      to: q.to,
      timeZone: zone,
      currency,
      visits: {
        planned: visits.filter((v) => v.state !== HomeVisitState.CANCELLED).length,
        finished: finished.length,
        missed: visits.filter((v) => v.state === HomeVisitState.NO_SHOW).length,
        endedAsUnsafe: visits.filter((v) => v.state === HomeVisitState.ABORTED_UNSAFE).length,
        cancelled: visits.filter((v) => v.state === HomeVisitState.CANCELLED).length,
      },
      continuity: { recurringPatients: recurring.length, sameNursePercent: seen ? Math.round((kept / seen) * 1000) / 10 : null },
      money: {
        /** Fees booked on finished visits, not money collected. Shift revenue is not included. */
        visitRevenueMinor,
        visitPayMinor,
        shiftPayMinor,
        visitContributionMinor: visitRevenueMinor === null || visitPayMinor === null ? null : visitRevenueMinor - visitPayMinor,
        notRecorded: ["travel", "consumables", "overtime premium", "overhead", "shift revenue"],
      },
      staff,
    };
  }
}
