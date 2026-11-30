import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeEgyptianNationalId, nationalIdDigits } from "./eg-national-id";

const NOW = new Date("2026-11-30T00:00:00Z");

describe("Egyptian national id decoding (format only)", () => {
  it("decodes century, birth date, governorate and sex from a synthetic number", () => {
    const d = decodeEgyptianNationalId("29001011234567", NOW)!;
    assert.equal(d.birthDate, "1990-01-01");
    assert.equal(d.governorateCode, "12");
    assert.equal(d.governorateEn, "Dakahlia");
    assert.equal(d.sex, "female"); // digit 13 = 6
    assert.equal(decodeEgyptianNationalId("30501011234577", NOW)!.birthDate, "2005-01-01");
    assert.equal(decodeEgyptianNationalId("30501011234577", NOW)!.sex, "male");
  });
  it("accepts Arabic-Indic digits and separators", () => {
    assert.equal(nationalIdDigits("٢٩٠٠١٠١١٢٣٤٥٦٧"), "29001011234567");
    assert.ok(decodeEgyptianNationalId("2900 1011 2345 67", NOW));
  });
  it("rejects bad length, century, date, future date and governorate", () => {
    for (const bad of ["123", "49001011234567", "29013321234567", "29001019934567", "39901011234567", ""]) assert.equal(decodeEgyptianNationalId(bad, NOW), null, bad);
    assert.equal(decodeEgyptianNationalId("29002301234567", NOW), null);
  });
});
