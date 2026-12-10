import { BadRequestException } from "@nestjs/common";
import { DateTime } from "luxon";
import { clinicDayZone } from "../scheduling/clinic-day.contract";
import type { PrismaService } from "../prisma/prisma.service";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The organisation's (or one branch's) IANA zone: the business calendar for every report. */
export const reportingZone = clinicDayZone as (prisma: PrismaService, tenantId: string, clinicId?: string) => Promise<string>;

export type ReportingRange = {
  /** UTC instants bounding the period, both inclusive. */
  start: Date;
  end: Date;
  /** The same period as calendar dates (YYYY-MM-DD) in the business zone. */
  from: string;
  to: string;
};

export function formatLocalYmd(d: Date, zone: string): string {
  return DateTime.fromJSDate(d).setZone(zone).toISODate()!;
}

function range(first: DateTime, last: DateTime): ReportingRange {
  return { start: first.startOf("day").toJSDate(), end: last.endOf("day").toJSDate(), from: first.toISODate()!, to: last.toISODate()! };
}

/**
 * Inclusive calendar range in the business time zone (not the server's).
 * If `from` and `to` are omitted or blank, uses the current calendar month.
 */
export function resolveReportingRange(fromStr: string | undefined, toStr: string | undefined, zone: string, now: Date = new Date()): ReportingRange {
  const f = fromStr?.trim() ?? "";
  const t = toStr?.trim() ?? "";

  if (f.length === 0 && t.length === 0) {
    const today = DateTime.fromJSDate(now).setZone(zone);
    return range(today.startOf("month"), today.endOf("month"));
  }

  if (f.length === 0 || t.length === 0) {
    throw new BadRequestException("Provide both from and to as YYYY-MM-DD, or omit both for the current month.");
  }

  if (!ISO_DAY.test(f) || !ISO_DAY.test(t)) {
    throw new BadRequestException("Invalid date format. Use YYYY-MM-DD for from and to.");
  }

  const first = DateTime.fromISO(f, { zone });
  const last = DateTime.fromISO(t, { zone });
  if (!first.isValid || !last.isValid) {
    throw new BadRequestException("Invalid calendar date in from or to.");
  }
  if (first > last) {
    throw new BadRequestException("from must be on or before to.");
  }

  return range(first, last);
}

/**
 * For paginated ledger-style lists (e.g. encounters) where query params may be
 * partially cleared in the UI or persisted oddly: never throw; fall back to the
 * current calendar month instead of {@link resolveReportingRange} rejecting the request.
 */
export function resolveLedgerListingRange(fromStr: string | undefined, toStr: string | undefined, zone: string, now: Date = new Date()): ReportingRange {
  try {
    return resolveReportingRange(fromStr, toStr, zone, now);
  } catch (e) {
    if (!(e instanceof BadRequestException)) throw e;
    return resolveReportingRange(undefined, undefined, zone, now);
  }
}
