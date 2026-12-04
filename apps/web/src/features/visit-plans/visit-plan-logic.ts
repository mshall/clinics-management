/** Visit plans in the browser: the choices a person makes and the rules the time picker enforces (the API checks the same rules again). Pure. */
export type PlanChoice = "ONE_TIME" | "W1" | "W2" | "W3" | "MONTHLY" | "SESSIONS";
export const PLAN_CHOICES: PlanChoice[] = ["ONE_TIME", "W1", "W2", "W3", "MONTHLY", "SESSIONS"];
export type VisitPlanSpec = { kind: "ONE_TIME" | "WEEKS" | "MONTHLY" | "SESSIONS"; startDate: string; weeks?: number; visitsPerWeek?: number; sessions?: number; weekdays?: number[]; timeOfDay?: string };
export type FreeSlot = { startsAt: string; endsAt: string };
export type Availability = { timezone: string; location: "HOME" | "CLINIC"; plan: { kind: string; from: string; to: string; visitsWanted: number; perWeek: number | null; periodDays: number | null }; days: { date: string; slots: FreeSlot[] }[]; suggestion: string[]; shortfall: number };

export function toSpec(c: { choice: PlanChoice; startDate: string; perWeek: number; sessions: number; capSessions: boolean; weekdays: number[]; timeOfDay: string }): VisitPlanSpec {
  const pref = { ...(c.weekdays.length ? { weekdays: c.weekdays } : {}), ...(c.timeOfDay ? { timeOfDay: c.timeOfDay } : {}) };
  switch (c.choice) {
    case "ONE_TIME": return { kind: "ONE_TIME", startDate: c.startDate, ...pref };
    case "W1": case "W2": case "W3": return { kind: "WEEKS", startDate: c.startDate, weeks: Number(c.choice.slice(1)), visitsPerWeek: c.perWeek, ...pref };
    case "MONTHLY": return { kind: "MONTHLY", startDate: c.startDate, visitsPerWeek: c.perWeek, ...pref };
    case "SESSIONS": return { kind: "SESSIONS", startDate: c.startDate, sessions: c.sessions, ...(c.capSessions ? { visitsPerWeek: c.perWeek } : {}), ...pref };
  }
}
export const needsPerWeek = (c: PlanChoice) => c === "W1" || c === "W2" || c === "W3" || c === "MONTHLY";

/** Index of the 7-day block of the plan window a date falls in (weeks are counted from the plan's first day). */
export function blockOf(from: string, date: string): number {
  return Math.floor((Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))) / 86_400_000 / 7);
}

/** Why a free time cannot be added to the selection right now (null: it can). One visit per day, the weekly cap, the total. */
export function blockReason(a: Availability, selected: Map<string, string>, date: string): "DAY_TAKEN" | "WEEK_FULL" | "ALL_CHOSEN" | null {
  if (selected.has(date)) return "DAY_TAKEN";
  if (selected.size >= a.plan.visitsWanted) return "ALL_CHOSEN";
  if (a.plan.perWeek !== null) {
    const b = blockOf(a.plan.from, date);
    const inWeek = [...selected.keys()].filter((d) => blockOf(a.plan.from, d) === b).length;
    if (inWeek >= a.plan.perWeek) return "WEEK_FULL";
  }
  return null;
}

/** The suggestion as a selection: date (clinic-local) -> start time. */
export function selectionFrom(a: Availability, starts: string[]): Map<string, string> {
  const byStart = new Map(a.days.flatMap((d) => d.slots.map((s) => [s.startsAt, d.date] as const)));
  const m = new Map<string, string>();
  for (const s of starts) { const d = byStart.get(s); if (d) m.set(d, s); }
  return m;
}

/** Days grouped into the plan's weeks for display. */
export function weeksOf(a: Availability): { index: number; days: Availability["days"] }[] {
  const out: { index: number; days: Availability["days"] }[] = [];
  for (const d of a.days) { const b = blockOf(a.plan.from, d.date); (out[b] ??= { index: b, days: [] }).days.push(d); }
  return out.filter(Boolean);
}
