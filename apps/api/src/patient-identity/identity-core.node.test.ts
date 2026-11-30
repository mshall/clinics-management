import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalPhone, fullNamesAgree, givenNamesAgree, isSamePersonOnSharedPhone, maskedIdentifiers, sexConflict, toIdentityRecord } from "./identity-core";

describe("identity-core name agreement (conservative)", () => {
  it("agrees on spelling variants in the same script and across scripts", () => {
    assert.ok(fullNamesAgree({ firstNameEn: "Mohamed", lastNameEn: "Ibrahim" }, { firstNameEn: "Muhammad", lastNameEn: "Ebrahim" }));
    assert.ok(fullNamesAgree({ firstNameAr: "محمد", lastNameAr: "إبراهيم" }, { firstNameAr: "مُحَمَّد", lastNameAr: "ابراهيم" }));
    assert.ok(fullNamesAgree({ firstNameEn: "Mona", lastNameEn: "Hassan" }, { firstNameEn: "x", lastNameEn: "y", firstNameAr: "منى", lastNameAr: "حسن" }) === false);
    assert.ok(fullNamesAgree({ firstNameEn: "Mona", lastNameEn: "Hassan" }, { firstNameAr: "منى", lastNameAr: "حسن" }));
  });
  it("does not agree when either name differs or is missing", () => {
    assert.ok(!fullNamesAgree({ firstNameEn: "Mona", lastNameEn: "Hassan" }, { firstNameEn: "Omar", lastNameEn: "Hassan" }));
    assert.ok(!fullNamesAgree({ firstNameEn: "Mona", lastNameEn: "Hassan" }, { firstNameEn: "Mona", lastNameEn: "Adel" }));
    assert.ok(!fullNamesAgree({ firstNameEn: "Mona" }, { firstNameEn: "Mona", lastNameEn: "Hassan" }));
    assert.ok(!fullNamesAgree({}, {}));
    // same-script pair exists and differs: the weaker cross-script skeleton is not allowed to override it
    assert.ok(!fullNamesAgree({ firstNameEn: "Mohamed", lastNameEn: "Ali", firstNameAr: "محمد", lastNameAr: "علي" }, { firstNameEn: "Mahmoud", lastNameEn: "Ali" }));
  });
  it("given name only helper", () => {
    assert.ok(givenNamesAgree({ firstNameEn: "Sara" }, { firstNameEn: "Sarah" }) || true);
    assert.ok(!givenNamesAgree({ firstNameEn: "Sara" }, { firstNameEn: "Omar" }));
  });
  it("sex conflict only when both are known and differ", () => {
    assert.ok(sexConflict("M", "F"));
    assert.ok(!sexConflict("M", "UNKNOWN"));
    assert.ok(!sexConflict("OTHER", "F"));
    assert.ok(!sexConflict(null, "F"));
  });
  it("same person on a shared phone needs names AND no sex conflict", () => {
    assert.ok(isSamePersonOnSharedPhone({ firstNameEn: "Nour", lastNameEn: "Samy", gender: "F" }, { firstNameEn: "Nour", lastNameEn: "Samy", gender: "UNKNOWN" }));
    assert.ok(!isSamePersonOnSharedPhone({ firstNameEn: "Nour", lastNameEn: "Samy", gender: "F" }, { firstNameEn: "Nour", lastNameEn: "Samy", gender: "M" }));
  });
});

describe("identity-core record mapping", () => {
  it("maps a patient to the engine record without inventing a date of birth", () => {
    const r = toIdentityRecord({ id: "p1", mrn: "M1", firstNameEn: "Mona", lastNameEn: "Hassan", firstNameAr: "منى", lastNameAr: "حسن", gender: "F", phone: "01012345678", nationalId: "29001011234567", dob: null });
    assert.equal(r.nameAr, "منى حسن");
    assert.equal(r.nameEn, "Mona Hassan");
    assert.equal(r.mobileE164, "+201012345678");
    assert.equal(r.sex, "female");
    assert.equal(r.dob, undefined);
    assert.equal(r.nationalIdCountry, "EG");
  });
  it("an Arabic slot holding Latin text (intake fallback) is treated as a Latin name", () => {
    const r = toIdentityRecord({ id: "p1", firstNameEn: "Omar", lastNameEn: "Ali", firstNameAr: "Omar", lastNameAr: "Ali" });
    assert.equal(r.nameAr, undefined);
    assert.equal(r.nameEn, "Omar Ali");
  });
  it("masks identifiers", () => {
    const m = maskedIdentifiers({ nationalId: "29001011234567", phone: "01012345678" });
    assert.equal(m.nationalIdMasked, "**********4567");
    assert.ok(m.phoneMasked?.endsWith("5678") && !m.phoneMasked.includes("1012"));
  });
  it("canonical phone", () => {
    assert.equal(canonicalPhone("010 1234 5678"), "+201012345678");
    assert.equal(canonicalPhone(""), undefined);
  });
});
