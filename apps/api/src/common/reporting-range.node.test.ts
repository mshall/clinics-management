import assert from "node:assert/strict";
import test from "node:test";
import { formatLocalYmd, resolveLedgerListingRange, resolveReportingRange } from "./reporting-range";

test("resolveReportingRange uses current month when both bounds omitted", () => {
  const { start, end } = resolveReportingRange(undefined, undefined, "Africa/Cairo");
  assert.ok(start.getTime() <= end.getTime());
});

test("resolveLedgerListingRange never throws on partial or blank query params", () => {
  const a = resolveLedgerListingRange("", "2026-05-31", "Africa/Cairo");
  const b = resolveLedgerListingRange("2026-05-01", "", "Africa/Cairo");
  const c = resolveLedgerListingRange("not-a-date", "2026-05-31", "Africa/Cairo");
  for (const { start, end } of [a, b, c]) {
    assert.ok(start.getTime() <= end.getTime());
  }
});

test("resolveLedgerListingRange accepts valid inclusive pair", () => {
  const { start, end } = resolveLedgerListingRange("2026-05-01", "2026-05-31", "Africa/Cairo");
  assert.equal(start.getFullYear(), 2026);
  assert.equal(end.getFullYear(), 2026);
  assert.ok(start.getTime() < end.getTime());
});

const CAIRO = "Africa/Cairo";
const hours = (r: { start: Date; end: Date }) => (r.end.getTime() + 1 - r.start.getTime()) / 3_600_000;

test("a reporting day is the organisation's day, whatever the server's zone is", () => {
  const r = resolveReportingRange("2026-12-01", "2026-12-01", CAIRO);
  assert.equal(r.start.toISOString(), "2026-11-30T22:00:00.000Z");
  assert.equal(r.end.toISOString(), "2026-12-01T21:59:59.999Z");
  assert.deepEqual([r.from, r.to], ["2026-12-01", "2026-12-01"]);
});

test("daylight saving gives 23 and 25 hour days (Cairo is not a fixed UTC+2)", () => {
  assert.equal(hours(resolveReportingRange("2026-04-24", "2026-04-24", CAIRO)), 23);
  assert.equal(hours(resolveReportingRange("2026-10-29", "2026-10-29", CAIRO)), 25);
  assert.equal(resolveReportingRange("2026-07-01", "2026-07-01", CAIRO).start.toISOString(), "2026-06-30T21:00:00.000Z");
});

test("the current month and year turn over at local midnight", () => {
  const now = new Date("2026-12-31T22:30:00Z"); // 00:30 on 1 January in Cairo
  const r = resolveReportingRange(undefined, undefined, CAIRO, now);
  assert.deepEqual([r.from, r.to], ["2027-01-01", "2027-01-31"]);
  assert.equal(formatLocalYmd(now, CAIRO), "2027-01-01");
});
