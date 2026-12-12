import { DateTime } from "luxon";
import type { ClinicStaff } from "./replacement-suggest";

/** Pure helpers for NurseWorkforceService (V5 §90/§92, V5.1 payroll draft). No I/O so they are unit tested without a database. */

export type LocalWindow = { day: string; startMin: number; endMin: number; weekday: number };

/** The visit as a local calendar day and minutes-from-midnight window. A visit that crosses midnight is cut at midnight (the engine works per day). */
export function localWindow(start: Date, end: Date, zone: string): LocalWindow {
  const s = DateTime.fromJSDate(start, { zone });
  const e = DateTime.fromJSDate(end, { zone });
  const day = s.toISODate()!;
  const startMin = s.hour * 60 + s.minute;
  const endMin = e.toISODate() === day ? e.hour * 60 + e.minute : 24 * 60;
  return { day, startMin, endMin, weekday: s.weekday % 7 };
}

type Reg = { id: string; status: string; registrationNumber: string; expiresAt: Date | null };

/** ProfessionalRegistration -> engine credential. Anything that is not exactly VERIFIED is treated as not valid; a missing record is simply absent. */
export function registrationsToCredentials(regs: readonly Reg[], zone: string): ClinicStaff["credentials"] {
  return regs.map((r) => ({
    id: r.id,
    kind: "PROFESSIONAL_LICENCE" as const,
    status: r.status === "VERIFIED" ? ("VERIFIED" as const) : r.status === "EXPIRED" ? ("EXPIRED" as const) : ("UNVERIFIED" as const),
    number: r.registrationNumber,
    ...(r.expiresAt ? { expiresOn: DateTime.fromJSDate(r.expiresAt, { zone }).toISODate()! } : {}),
  }));
}

/** Minutes between two instants, never negative. */
export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));

export type ShiftRow = { nurseId: string; durationHours: number; checkInAt: Date | null; checkOutAt: Date | null };

/** Approved minutes come from the booked shift; worked minutes only from recorded check-in and check-out (never guessed). */
export function attendanceFromShifts(rows: readonly ShiftRow[]): Array<{ staffId: string; approvedMinutes: number; workedMinutes: number }> {
  const by = new Map<string, { approvedMinutes: number; workedMinutes: number }>();
  for (const r of rows) {
    const cur = by.get(r.nurseId) ?? { approvedMinutes: 0, workedMinutes: 0 };
    cur.approvedMinutes += r.durationHours * 60;
    if (r.checkInAt && r.checkOutAt) cur.workedMinutes += minutesBetween(r.checkInAt, r.checkOutAt);
    by.set(r.nurseId, cur);
  }
  return [...by.entries()].map(([staffId, v]) => ({ staffId, ...v })).sort((a, b) => a.staffId.localeCompare(b.staffId));
}

/** Money as integer minor units (piastres) from a decimal amount. */
export const toMinor = (amount: number | string | null | undefined) => Math.round(Number(amount ?? 0) * 100);
