import { test } from "node:test";
import assert from "node:assert/strict";
import { DateTime } from "luxon";
import { availabilityByDay, checkSelection, nextPeriod, patternOf, planShape, suggestVisits, VisitPlanError, type FreeSlot } from "./visit-plan";

const Z = "Africa/Cairo";
const NOW = new Date("2027-01-01T00:00:00Z");
/** Free slots every day of the window at 09:00, 10:00, 16:00 (Cairo), except listed days. */
function slots(from: string, days: number, busy: string[] = []): FreeSlot[] {
  const out: FreeSlot[] = [];
  for (let i = 0; i < days; i++) {
    const d = DateTime.fromISO(from, { zone: Z }).plus({ days: i });
    if (busy.includes(d.toISODate()!)) continue;
    for (const h of [9, 10, 16]) { const s = d.set({ hour: h }); out.push({ startsAt: s.toUTC().toISO()!, endsAt: s.plus({ minutes: 45 }).toUTC().toISO()! }); }
  }
  return out;
}
const code = (fn: () => unknown) => { try { fn(); return "none"; } catch (e) { return e instanceof VisitPlanError ? e.code : String(e); } };

test("plan shapes: one visit; 1-3 weeks x N per week; monthly = 4-week periods; sessions; every invalid choice has a stable code", () => {
  assert.deepEqual(planShape({ kind: "ONE_TIME", startDate: "2027-01-02" }, Z), { kind: "ONE_TIME", from: "2027-01-02", to: "2027-01-16", visitsWanted: 1, perWeek: null, periodDays: null });
  assert.deepEqual(planShape({ kind: "WEEKS", startDate: "2027-01-02", weeks: 2, visitsPerWeek: 3 }, Z), { kind: "WEEKS", from: "2027-01-02", to: "2027-01-16", visitsWanted: 6, perWeek: 3, periodDays: null });
  assert.deepEqual(planShape({ kind: "MONTHLY", startDate: "2027-01-02", visitsPerWeek: 2 }, Z), { kind: "MONTHLY", from: "2027-01-02", to: "2027-01-30", visitsWanted: 8, perWeek: 2, periodDays: 28 });
  assert.equal(planShape({ kind: "SESSIONS", startDate: "2027-01-02", sessions: 10, visitsPerWeek: 2 }, Z).visitsWanted, 10);
  assert.equal(code(() => planShape({ kind: "WEEKS", startDate: "2027-01-02", weeks: 4, visitsPerWeek: 2 }, Z)), "PLAN_WEEKS_INVALID");
  assert.equal(code(() => planShape({ kind: "WEEKS", startDate: "2027-01-02", weeks: 1 }, Z)), "PLAN_PER_WEEK_REQUIRED");
  assert.equal(code(() => planShape({ kind: "MONTHLY", startDate: "2027-01-02", visitsPerWeek: 8 }, Z)), "PLAN_PER_WEEK_INVALID");
  assert.equal(code(() => planShape({ kind: "SESSIONS", startDate: "2027-01-02", sessions: 0 }, Z)), "PLAN_SESSIONS_INVALID");
  assert.equal(code(() => planShape({ kind: "YEARLY" as never, startDate: "2027-01-02" }, Z)), "PLAN_KIND_INVALID");
  assert.equal(code(() => planShape({ kind: "ONE_TIME", startDate: "soon" }, Z)), "PLAN_START_INVALID");
  assert.equal(code(() => planShape({ kind: "ONE_TIME", startDate: "2027-01-02", weekdays: [0] }, Z)), "PLAN_WEEKDAYS_INVALID");
});

test("availability: every day of the window is listed (full days with no slots), past slots are dropped, slots in clinic-local days", () => {
  const shape = planShape({ kind: "WEEKS", startDate: "2027-01-02", weeks: 1, visitsPerWeek: 2 }, Z);
  const days = availabilityByDay(shape, slots("2027-01-02", 7, ["2027-01-04"]), Z, NOW);
  assert.equal(days.length, 7); assert.deepEqual(days.find((d) => d.date === "2027-01-04")!.slots, []);
  assert.equal(days[0]!.slots.length, 3);
});

test("suggestion: 3 visits a week for 2 weeks, spread over the week, at the preferred time; busy days skipped; shortfall reported", () => {
  const spec = { kind: "WEEKS" as const, startDate: "2027-01-02", weeks: 2, visitsPerWeek: 3, timeOfDay: "16:00" };
  const shape = planShape(spec, Z);
  const { picks, shortfall } = suggestVisits(shape, spec, availabilityByDay(shape, slots("2027-01-02", 14), Z, NOW), Z);
  assert.equal(picks.length, 6); assert.equal(shortfall, 0);
  checkSelection(shape, picks.map((p) => p.startsAt), Z); // the suggestion is itself a valid selection
  assert.ok(picks.every((p) => DateTime.fromISO(p.startsAt, { zone: Z }).hour === 16));
  const week1 = picks.slice(0, 3).map((p) => DateTime.fromISO(p.startsAt, { zone: Z }).day);
  assert.ok(week1[1]! - week1[0]! >= 2 && week1[2]! - week1[1]! >= 2, `spread over the week: ${week1}`);
  // only 2 free days in week 2: 3 + 2 placed, 1 short
  const busy = ["2027-01-09", "2027-01-10", "2027-01-11", "2027-01-12", "2027-01-13"];
  const r = suggestVisits(shape, spec, availabilityByDay(shape, slots("2027-01-02", 14, busy), Z, NOW), Z);
  assert.equal(r.picks.length, 5); assert.equal(r.shortfall, 1);
});

test("suggestion honours preferred weekdays; one visit = the earliest free day", () => {
  const spec = { kind: "MONTHLY" as const, startDate: "2027-01-02", visitsPerWeek: 2, weekdays: [1, 4] }; // Monday and Thursday
  const shape = planShape(spec, Z);
  const { picks } = suggestVisits(shape, spec, availabilityByDay(shape, slots("2027-01-02", 28), Z, NOW), Z);
  assert.equal(picks.length, 8); assert.ok(picks.every((p) => [1, 4].includes(DateTime.fromISO(p.startsAt, { zone: Z }).weekday)));
  const one = planShape({ kind: "ONE_TIME", startDate: "2027-01-02" }, Z);
  const r = suggestVisits(one, {}, availabilityByDay(one, slots("2027-01-02", 14, ["2027-01-02"]), Z, NOW), Z);
  assert.equal(r.picks.length, 1); assert.equal(DateTime.fromISO(r.picks[0]!.startsAt, { zone: Z }).toISODate(), "2027-01-03");
});

test("selection check: exact count, inside the window, one per day, weekly cap", () => {
  const shape = planShape({ kind: "WEEKS", startDate: "2027-01-02", weeks: 1, visitsPerWeek: 2 }, Z);
  const at = (d: string, h = 10) => DateTime.fromISO(`${d}T${String(h).padStart(2, "0")}:00`, { zone: Z }).toUTC().toISO()!;
  assert.equal(code(() => checkSelection(shape, [at("2027-01-03"), at("2027-01-05")], Z)), "none");
  assert.equal(code(() => checkSelection(shape, [at("2027-01-03")], Z)), "PLAN_SELECTION_COUNT");
  assert.equal(code(() => checkSelection(shape, [at("2027-01-03"), at("2027-01-03", 16)], Z)), "PLAN_SELECTION_SAME_DAY");
  assert.equal(code(() => checkSelection(shape, [at("2027-01-03"), at("2027-01-12")], Z)), "PLAN_SELECTION_OUTSIDE");
  const cap = planShape({ kind: "SESSIONS", startDate: "2027-01-02", sessions: 3, visitsPerWeek: 2 }, Z);
  assert.equal(code(() => checkSelection(cap, [at("2027-01-03"), at("2027-01-04"), at("2027-01-05")], Z)), "PLAN_SELECTION_PER_WEEK");
  assert.equal(code(() => checkSelection(cap, [at("2027-01-03"), at("2027-01-04"), at("2027-01-10")], Z)), "none");
});

test("monthly subscription renewal: the next period starts when the current one ends and keeps the weekdays and time the patient had", () => {
  const spec = { kind: "MONTHLY" as const, startDate: "2027-01-02", visitsPerWeek: 2 };
  assert.equal(nextPeriod(spec, "2027-01-02", Z).startDate, "2027-01-30");
  assert.equal(code(() => nextPeriod({ kind: "WEEKS", startDate: "2027-01-02", weeks: 1, visitsPerWeek: 1 }, "2027-01-02", Z)), "PLAN_NOT_SUBSCRIPTION");
  const at = (d: string, h: number) => DateTime.fromISO(`${d}T${h}:00`, { zone: Z }).toUTC().toISO()!;
  assert.deepEqual(patternOf([at("2027-01-04", 16), at("2027-01-07", 16), at("2027-01-11", 10)], Z), { weekdays: [1, 4], timeOfDay: "16:00" });
});
