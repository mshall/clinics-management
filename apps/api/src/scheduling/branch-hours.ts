import { DateTime } from "luxon";

/**
 * CM03 (founder-approved, flag clinic.branch_hours_v2): per-weekday branch hours and a dated exception calendar (holidays and closures, special hours such
 * as Ramadan). The slot engine is unchanged: the hours become extra blocked periods for the day, so with nothing configured the engine gets exactly the
 * same input as before and the slots are byte-identical (parity test). DST-safe: every boundary is computed in the clinic's own time zone.
 */
export type BranchWeekdayHours = { weekday: number; opensAt: string; closesAt: string; closed: boolean }; // weekday 1 = Monday ... 7 = Sunday (ISO)
export type BranchException = { startDate: string; endDate: string; kind: "CLOSED" | "SPECIAL_HOURS"; opensAt?: string | null; closesAt?: string | null };
export type ClosedInterval = { start: Date; end: Date };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const validHhmm = (v: string) => HHMM.test(v);
const minutes = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h! * 60 + m!; };
/** "00:00" as a closing time means until the end of the day (same rule as the clinic opening/closing strings). */
const closingMinutes = (hhmm: string) => (hhmm === "00:00" ? 24 * 60 : minutes(hhmm));

export function assertWindow(opensAt: string, closesAt: string): void {
  if (!validHhmm(opensAt) || !validHhmm(closesAt)) throw new RangeError("times are HH:mm");
  if (minutes(opensAt) >= closingMinutes(closesAt)) throw new RangeError("opening must be before closing");
}

/**
 * The closed intervals of one local date, or [] when nothing constrains it:
 *  - a CLOSED exception covering the date closes the whole day (holiday, branch closure);
 *  - else a SPECIAL_HOURS exception covering the date sets that day's window (Ramadan hours);
 *  - else the weekday row (closed = whole day, otherwise its window);
 *  - a weekday without a row, and a clinic without any row or exception, is not constrained (today's behaviour).
 */
export function closedIntervalsForDay(localDate: string, zone: string, hours: BranchWeekdayHours[], exceptions: BranchException[]): ClosedInterval[] {
  const day = DateTime.fromISO(localDate, { zone }).startOf("day");
  if (!day.isValid) throw new RangeError("invalid local date");
  const dayStart = day.toUTC().toJSDate();
  const dayEnd = day.plus({ days: 1 }).startOf("day").toUTC().toJSDate();
  const covering = exceptions.filter((e) => e.startDate <= localDate && localDate <= e.endDate);
  if (covering.some((e) => e.kind === "CLOSED")) return [{ start: dayStart, end: dayEnd }];
  let window: { opensAt: string; closesAt: string } | null = null;
  const special = covering.find((e) => e.kind === "SPECIAL_HOURS" && e.opensAt && e.closesAt);
  if (special) window = { opensAt: special.opensAt!, closesAt: special.closesAt! };
  else {
    const row = hours.find((h) => h.weekday === day.weekday);
    if (!row) return [];
    if (row.closed) return [{ start: dayStart, end: dayEnd }];
    window = { opensAt: row.opensAt, closesAt: row.closesAt };
  }
  const at = (hhmm: string) => { const m = minutes(hhmm); return day.set({ hour: Math.floor(m / 60), minute: m % 60 }).toUTC().toJSDate(); }; // wall-clock time (DST-safe)
  const open = at(window.opensAt);
  const close = window.closesAt === "00:00" ? dayEnd : at(window.closesAt);
  const out: ClosedInterval[] = [];
  if (open > dayStart) out.push({ start: dayStart, end: open });
  if (close < dayEnd) out.push({ start: close, end: dayEnd });
  return out;
}
