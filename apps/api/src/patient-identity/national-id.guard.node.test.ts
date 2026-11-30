import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { guardNationalId } from "./national-id.guard";

const NOW = new Date("2026-11-30T00:00:00Z");
const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return e instanceof BadRequestException ? (e.getResponse() as { code: string }).code : "OTHER"; }
  return null;
};
// Synthetic number (belongs to nobody): century 2, born 1990-01-01, governorate 12 (Dakahlia), digit 13 = 6 (even, so female).
const NID_SYNTHETIC = "29001011234567";

describe("Egyptian National ID guard (format check only)", () => {
  it("does nothing outside the Egyptian market or without an id", () => {
    assert.equal(guardNationalId({ marketCode: "SA", nationalId: "123" }), null);
    assert.equal(guardNationalId({ marketCode: null, nationalId: "abc" }), null);
    assert.equal(guardNationalId({ marketCode: "EG", nationalId: "" }), null);
  });

  it("rejects impossible ids with NATIONAL_ID_INVALID (length, century, date, governorate)", () => {
    for (const bad of ["123", "abc", "49001011234567", "29013321234567", "29001019934567", "2900101123456"]) {
      assert.equal(code(() => guardNationalId({ marketCode: "EG", nationalId: bad, now: NOW })), "NATIONAL_ID_INVALID", bad);
    }
  });

  it("returns the decoded fields for the UI to OFFER (format check only, check digit not verified)", () => {
    const d = guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, now: NOW })!;
    assert.equal(d.birthDate, "1990-01-01");
    assert.equal(d.governorateCode, "12");
    assert.equal(d.formatCheckOnly, true);
    assert.equal(d.checkDigitVerified, false);
  });

  it("a differing date of birth or sex is a 400 unless the staff acknowledged it", () => {
    const d = guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, now: NOW })!;
    assert.equal(code(() => guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, dob: "1991-01-01", now: NOW })), "NATIONAL_ID_DOB_MISMATCH");
    const wrongSex = d.sex === "male" ? "F" : "M";
    assert.equal(code(() => guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, gender: wrongSex, now: NOW })), "NATIONAL_ID_SEX_MISMATCH");
    assert.equal(code(() => guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, dob: "1991-01-01", gender: wrongSex, identityMismatchAcknowledged: true, now: NOW })), null);
    // agreeing values pass; UNKNOWN / OTHER never conflict
    assert.equal(code(() => guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, dob: "1990-01-01", gender: d.sex === "male" ? "M" : "F", now: NOW })), null);
    assert.equal(code(() => guardNationalId({ marketCode: "EG", nationalId: NID_SYNTHETIC, gender: "UNKNOWN", now: NOW })), null);
  });

  it("never puts the number in the error body", () => {
    try { guardNationalId({ marketCode: "EG", nationalId: "49001011234567", now: NOW }); assert.fail("must throw"); }
    catch (e) { assert.ok(!JSON.stringify((e as BadRequestException).getResponse()).includes("49001011234567")); }
  });
});
