/** CM04 pure rules: every field optional, a contact needs name and phone, dates and choices validated, membership status by date. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptJson, encryptJson } from "../common/pii-crypto";
import { decryptVisitAddress, encryptVisitAddress } from "../home-visits/address-crypto";
import { assertValidity, membershipStatus, parseAddress, parseChoice, parseDate, parseEmergencyContact, parseMemberNumber, PREFERRED_CHANNELS } from "./patient-profile";

const code = (fn: () => unknown) => { try { fn(); return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };

describe("CM04 patient profile rules", () => {
  it("address: trimmed known fields only, empty means clear, too long refused", () => {
    assert.deepEqual(parseAddress({ line1: " 12 Tahrir St ", city: "Cairo", unknown: "x", district: "" }), { line1: "12 Tahrir St", city: "Cairo" });
    assert.equal(parseAddress({}), null);
    assert.equal(parseAddress(null), null);
    assert.equal(code(() => parseAddress({ line1: "x".repeat(201) })), "PROFILE_FIELD_INVALID");
    assert.equal(code(() => parseAddress("Cairo")), "PROFILE_FIELD_INVALID");
  });
  it("emergency contact: name and phone together, a real phone, empty means clear", () => {
    assert.deepEqual(parseEmergencyContact({ name: "Mona", phone: "+20 100 123 4567", relation: "Sister" }), { name: "Mona", phone: "+20 100 123 4567", relation: "Sister" });
    assert.equal(parseEmergencyContact({ name: "", phone: "" }), null);
    assert.equal(code(() => parseEmergencyContact({ name: "Mona" })), "EMERGENCY_CONTACT_INCOMPLETE");
    assert.equal(code(() => parseEmergencyContact({ name: "Mona", phone: "call me" })), "PROFILE_FIELD_INVALID");
  });
  it("choices, dates, member number and validity", () => {
    assert.equal(parseChoice("SMS", PREFERRED_CHANNELS, "c"), "SMS");
    assert.equal(parseChoice("", PREFERRED_CHANNELS, "c"), null);
    assert.equal(code(() => parseChoice("FAX", PREFERRED_CHANNELS, "c")), "PROFILE_FIELD_INVALID");
    assert.equal(parseDate("2027-02-28", "d"), "2027-02-28");
    assert.equal(code(() => parseDate("28/02/2027", "d")), "PROFILE_FIELD_INVALID");
    assert.equal(code(() => parseMemberNumber("  ")), "MEMBER_NUMBER_REQUIRED");
    assert.equal(code(() => assertValidity("2027-02-01", "2027-01-31")), "MEMBERSHIP_DATES_INVALID");
    assert.equal(code(() => assertValidity("2027-02-01", "2027-02-01")), "OK");
  });
  it("membership status on a date: ended, not yet valid, expired, active (open ends unbounded)", () => {
    const m = (active: boolean, validFrom: string | null, validUntil: string | null) => ({ active, validFrom, validUntil });
    assert.equal(membershipStatus(m(false, null, null), "2027-01-01"), "ENDED");
    assert.equal(membershipStatus(m(true, "2027-02-01", null), "2027-01-31"), "NOT_YET_VALID");
    assert.equal(membershipStatus(m(true, null, "2026-12-31"), "2027-01-01"), "EXPIRED");
    assert.equal(membershipStatus(m(true, "2027-01-01", "2027-01-01"), "2027-01-01"), "ACTIVE");
    assert.equal(membershipStatus(m(true, null, null), "2027-01-01"), "ACTIVE");
  });
  it("encryption: the purpose and tenant are bound in; the home-visit address format is unchanged", () => {
    const c = encryptJson({ a: 1 }, "t1:patient-address");
    assert.deepEqual(decryptJson(c, "t1:patient-address"), { a: 1 });
    assert.equal(decryptJson(c, "t1:patient-emergency-contact"), null);
    assert.equal(decryptJson(c, "t2:patient-address"), null);
    const hv = encryptVisitAddress({ district: "maadi", line1: "Road 9" }, "t1");
    assert.deepEqual(decryptVisitAddress(hv, "t1"), { district: "maadi", line1: "Road 9" });
    assert.deepEqual(decryptJson(hv, "t1"), { district: "maadi", line1: "Road 9" }, "same cipher and AAD as before the move to common");
  });
});
