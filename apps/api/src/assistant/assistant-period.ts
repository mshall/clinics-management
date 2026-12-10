import { DateTime } from "luxon";
import { resolveLedgerListingRange, resolveReportingRange } from "../common/reporting-range";

const MONTH_NAMES: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

function parseCalendarMonthInMessage(m: string, today: DateTime): { from: string; to: string; labelEn: string; labelAr: string } | null {
  const match = m.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b(?:\s+(\d{4}))?/,
  );
  if (!match) return null;
  const monthIndex = MONTH_NAMES[match[1]!];
  if (monthIndex === undefined) return null;
  const year = match[2] ? Number.parseInt(match[2], 10) : today.year;
  const month = DateTime.utc(year, monthIndex + 1, 1);
  const label = `${match[1]} ${year}`;
  return { from: month.toISODate()!, to: month.endOf("month").toISODate()!, labelEn: label, labelAr: label };
}

export type AssistantPeriod = {
  start: Date;
  end: Date;
  /** Calendar dates in the business zone. */
  from: string;
  to: string;
  labelEn: string;
  labelAr: string;
};

/** Parse common period phrases; default = current calendar month in the business zone. */
export function resolveAssistantPeriod(message: string, zone: string, now: Date = new Date()): AssistantPeriod {
  const m = message.toLowerCase();
  const today = DateTime.fromJSDate(now).setZone(zone);
  const period = (from: string | undefined, to: string | undefined, labelEn?: string, labelAr?: string): AssistantPeriod => {
    const r = resolveLedgerListingRange(from, to, zone, now);
    return { ...r, labelEn: labelEn ?? `${r.from} → ${r.to}`, labelAr: labelAr ?? `${r.from} → ${r.to}` };
  };

  const month = parseCalendarMonthInMessage(m, today);
  if (month) return period(month.from, month.to, month.labelEn, month.labelAr);
  if (/last month|previous month|الشهر الماضي/.test(m)) {
    const last = today.minus({ months: 1 });
    return period(last.startOf("month").toISODate()!, last.endOf("month").toISODate()!);
  }
  if (/this year|السنة الحالية/.test(m)) {
    const from = today.startOf("year").toISODate()!;
    const to = today.endOf("year").toISODate()!;
    return period(from, to, `year to date (${from} → ${to})`, `من بداية السنة (${from} → ${to})`);
  }
  if (/\b\d{4}-\d{2}-\d{2}\b.*\b(to|through|-|until)\b.*\b\d{4}-\d{2}-\d{2}\b/i.test(m)) {
    const dates = m.match(/\b(\d{4}-\d{2}-\d{2})\b/g);
    if (dates && dates.length >= 2) return period(dates[0], dates[1]);
  }
  const current = resolveReportingRange(undefined, undefined, zone, now);
  return { ...current, labelEn: "current calendar month", labelAr: "الشهر التقويمي الحالي" };
}
