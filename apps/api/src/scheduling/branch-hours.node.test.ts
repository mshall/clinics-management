/** CM03 closing rules, DST-safe: nothing configured = no closed time; weekday window; closed weekday; holiday; special hours; 00:00 = end of day. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertWindow, closedIntervalsForDay, type BranchWeekdayHours } from "./branch-hours";

const iso = (xs: { start: Date; end: Date }[]) => xs.map((x) => [x.start.toISOString(), x.end.toISOString()]);
const MON: BranchWeekdayHours = { weekday: 1, opensAt: "09:00", closesAt: "17:00", closed: false };

describe("CM03 branch hours rules", () => {
  it("nothing configured, or a weekday without a row: no closed time (today's behaviour)", () => {
    assert.deepEqual(closedIntervalsForDay("2026-12-07", "Africa/Cairo", [], []), []);
    assert.deepEqual(closedIntervalsForDay("2026-12-08", "Africa/Cairo", [MON], []), [], "Tuesday has no row");
  });
  it("a weekday window closes before opening and after closing, in the clinic's time zone", () => {
    assert.deepEqual(iso(closedIntervalsForDay("2026-12-07", "Africa/Cairo", [MON], [])), [["2026-12-06T22:00:00.000Z", "2026-12-07T07:00:00.000Z"], ["2026-12-07T15:00:00.000Z", "2026-12-07T22:00:00.000Z"]]);
    assert.deepEqual(iso(closedIntervalsForDay("2026-12-07", "Africa/Cairo", [{ ...MON, closesAt: "00:00" }], [])), [["2026-12-06T22:00:00.000Z", "2026-12-07T07:00:00.000Z"]], "00:00 = open until the end of the day");
  });
  it("a closed weekday, a holiday and a closure close the whole day; special hours replace the weekday window", () => {
    assert.equal(closedIntervalsForDay("2026-12-07", "Africa/Cairo", [{ ...MON, closed: true }], []).length, 1);
    const hol = closedIntervalsForDay("2026-12-07", "Africa/Cairo", [MON], [{ startDate: "2026-12-06", endDate: "2026-12-08", kind: "CLOSED" }]);
    assert.deepEqual(iso(hol), [["2026-12-06T22:00:00.000Z", "2026-12-07T22:00:00.000Z"]]);
    const ram = closedIntervalsForDay("2026-12-07", "Africa/Cairo", [MON], [{ startDate: "2026-12-01", endDate: "2026-12-30", kind: "SPECIAL_HOURS", opensAt: "10:00", closesAt: "15:00" }]);
    assert.deepEqual(iso(ram), [["2026-12-06T22:00:00.000Z", "2026-12-07T08:00:00.000Z"], ["2026-12-07T13:00:00.000Z", "2026-12-07T22:00:00.000Z"]]);
  });
  it("DST: on Cairo's summer-time day 09:00 is still 09:00 local", () => {
    const fri: BranchWeekdayHours = { weekday: 5, opensAt: "09:00", closesAt: "17:00", closed: false };
    const r = closedIntervalsForDay("2026-04-24", "Africa/Cairo", [fri], []); // summer time begins that day
    assert.equal(r[0]!.end.toISOString(), "2026-04-24T06:00:00.000Z", "09:00 at UTC+3");
    assert.equal(r[1]!.start.toISOString(), "2026-04-24T14:00:00.000Z", "17:00 at UTC+3");
  });
  it("windows are checked", () => {
    assert.throws(() => assertWindow("17:00", "09:00"));
    assert.throws(() => assertWindow("9:00", "17:00"));
    assert.doesNotThrow(() => assertWindow("09:00", "00:00"));
  });
});
