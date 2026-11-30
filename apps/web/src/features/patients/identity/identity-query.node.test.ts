import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { queryIsWorthSending } from "./identity-query";

describe("match panel only calls the server for an informative query", () => {
  it("14 digit id, a phone, or a name with a date of birth", () => {
    assert.equal(queryIsWorthSending({ nationalId: "29001011234567" }), true);
    assert.equal(queryIsWorthSending({ nationalId: "2900101" }), false);
    assert.equal(queryIsWorthSending({ phone: "01012345678" }), true);
    assert.equal(queryIsWorthSending({ phone: "0101" }), false);
    assert.equal(queryIsWorthSending({ nameEn: "Mona Hassan", dob: "1990-01-01" }), true);
    assert.equal(queryIsWorthSending({ nameEn: "Mona Hassan" }), false);
    assert.equal(queryIsWorthSending({ nameEn: "Mona", dob: "1990-01-01" }), false);
    assert.equal(queryIsWorthSending({}), false);
  });
});
