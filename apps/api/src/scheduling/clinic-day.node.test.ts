import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clinicDay } from "./clinic-day";

describe("clinic day", () => {
  it("after midnight in Cairo is already the new day, whatever the server's zone", () => {
    const d = clinicDay("Africa/Cairo", new Date("2026-12-09T23:30:00Z"));
    assert.equal(d.date, "2026-12-10");
    assert.equal(d.start.toISOString(), "2026-12-09T22:00:00.000Z");
    assert.equal(d.end.toISOString(), "2026-12-10T22:00:00.000Z");
  });
  it("reads a calendar date in the clinic's zone", () => {
    assert.equal(clinicDay("Asia/Dubai", "2026-12-10").start.toISOString(), "2026-12-09T20:00:00.000Z");
  });
  it("falls back to UTC for an unknown zone", () => {
    assert.equal(clinicDay("Nowhere/City", "2026-12-10").start.toISOString(), "2026-12-10T00:00:00.000Z");
  });
});
