import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { fetchClinicScopeIds } from "../common/clinic-scope";
import { PrismaService } from "../prisma/prisma.service";
import { computeOnboardingAnalytics, type EventGroup } from "./onboarding-analytics";

const DAY = 86_400_000;
export const ANALYTICS_MAX_DAYS = 366;

/** `YYYY-MM-DD` (UTC). Returns [from inclusive, to exclusive). Default: the last 30 days up to and including today. */
export function resolveRange(from?: string, to?: string, now = new Date()): { from: Date; to: Date; fromDay: string; toDay: string } {
  const parse = (s: string): Date => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BadRequestException({ code: "RANGE_INVALID", message: "from and to must be YYYY-MM-DD" });
    const d = new Date(`${s}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new BadRequestException({ code: "RANGE_INVALID", message: "from and to must be real dates" });
    return d;
  };
  const toDate = to ? parse(to) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const fromDate = from ? parse(from) : new Date(toDate.getTime() - 29 * DAY);
  if (fromDate.getTime() > toDate.getTime()) throw new BadRequestException({ code: "RANGE_INVALID", message: "from is after to" });
  if ((toDate.getTime() - fromDate.getTime()) / DAY + 1 > ANALYTICS_MAX_DAYS) throw new BadRequestException({ code: "RANGE_TOO_LONG", message: `At most ${ANALYTICS_MAX_DAYS} days` });
  return { from: fromDate, to: new Date(toDate.getTime() + DAY), fromDay: fromDate.toISOString().slice(0, 10), toDay: toDate.toISOString().slice(0, 10) };
}

/** Aggregates only: nothing returned here identifies a patient. Tenant scoped; branch managers see only their branches. */
@Injectable()
export class OnboardingAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(tenantId: string, user: JwtUser, q: { from?: string; to?: string; clinicId?: string }) {
    const range = resolveRange(q.from, q.to);
    const scope = await fetchClinicScopeIds(this.prisma, tenantId, user);
    if (q.clinicId) {
      const clinic = await this.prisma.clinic.findFirst({ where: { id: q.clinicId, tenantId }, select: { id: true } });
      if (!clinic) throw new BadRequestException({ code: "CLINIC_NOT_FOUND", message: "Unknown branch" });
      if (scope !== null && !scope.includes(q.clinicId)) throw new BadRequestException({ code: "CLINIC_NOT_FOUND", message: "Unknown branch" });
    }
    const clinicFilter: string | { in: string[] } | undefined = q.clinicId ? q.clinicId : scope ? { in: scope } : undefined;
    const evWhere: Prisma.OnboardingEventWhereInput = { tenantId, createdAt: { gte: range.from, lt: range.to }, ...(clinicFilter ? { clinicId: clinicFilter } : {}) };
    const invWhere: Prisma.RegistrationInviteWhereInput = { tenantId, createdAt: { gte: range.from, lt: range.to }, ...(clinicFilter ? { clinicId: clinicFilter } : {}) };

    const [rows, durationRows, invCreated, invSent, invDelivered, invOpened, invCompleted, invExpired, invFailed, clinics] = await Promise.all([
      this.prisma.onboardingEvent.groupBy({ by: ["clinicId", "channel", "stage", "created", "origin", "matchOutcome", "corrected", "duplicateConfirmed"], where: evWhere, _sum: { count: true } }),
      this.prisma.onboardingEvent.findMany({ where: { ...evWhere, stage: "COMPLETED", durationMs: { not: null } }, select: { durationMs: true }, take: 100_000 }),
      this.prisma.registrationInvite.count({ where: invWhere }),
      this.prisma.registrationInvite.count({ where: { ...invWhere, sentAt: { not: null } } }),
      this.prisma.registrationInvite.count({ where: { ...invWhere, deliveredAt: { not: null } } }),
      this.prisma.registrationInvite.count({ where: { ...invWhere, openedAt: { not: null } } }),
      this.prisma.registrationInvite.count({ where: { ...invWhere, completedAt: { not: null } } }),
      this.prisma.registrationInvite.count({ where: { ...invWhere, status: "EXPIRED" } }),
      this.prisma.registrationInvite.count({ where: { ...invWhere, status: "FAILED" } }),
      this.prisma.clinic.findMany({ where: { tenantId, ...(scope ? { id: { in: scope } } : {}) }, select: { id: true, nameEn: true } }),
    ]);

    const groups: EventGroup[] = rows.map((r) => ({
      clinicId: r.clinicId, channel: r.channel, stage: r.stage, created: r.created, origin: r.origin, matchOutcome: r.matchOutcome,
      corrected: r.corrected, duplicateConfirmed: r.duplicateConfirmed, count: r._sum.count ?? 0,
    }));
    const result = computeOnboardingAnalytics({
      groups,
      durationsMs: durationRows.map((d) => d.durationMs!).filter((n) => typeof n === "number"),
      invites: { created: invCreated, sent: invSent, delivered: invDelivered, opened: invOpened, completed: invCompleted, expired: invExpired, failed: invFailed },
      clinicNames: Object.fromEntries(clinics.map((c) => [c.id, c.nameEn])),
    });
    return { range: { from: range.fromDay, to: range.toDay, timezone: "UTC" }, clinicId: q.clinicId ?? null, ...result };
  }
}
