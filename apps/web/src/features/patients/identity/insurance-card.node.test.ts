import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { insuranceDraftToValues, insuranceHasValues, recogniserHintKey, EMPTY_INSURANCE } from "./insurance-card";

const ex = <T,>(value: T, uncertain = false) => ({ value, confidence: 0.9, uncertain });

describe("insurance card draft", () => {
  it("maps insurer, member id, policy and expiry; month precision stays a month", () => {
    const r = insuranceDraftToValues({ insurer: ex("Acme Health"), memberId: ex("A1234567", true), policyNo: null, expiry: ex({ date: "2027-03-31", precision: "month" }) });
    assert.deepEqual(r.values, { insurer: "Acme Health", memberId: "A1234567", policyNo: "", expiry: "2027-03" });
    assert.deepEqual(r.uncertain, ["memberId"]);
    assert.equal(insuranceDraftToValues({ expiry: ex({ date: "2027-03-31", precision: "day" }) }).values.expiry, "2027-03-31");
  });
  it("an empty or missing draft gives empty values", () => {
    assert.deepEqual(insuranceDraftToValues(null).values, EMPTY_INSURANCE);
    assert.equal(insuranceHasValues(EMPTY_INSURANCE), false);
    assert.equal(insuranceHasValues({ ...EMPTY_INSURANCE, policyNo: " 12 " }), true);
  });
  it("retake and unavailable give a hint, ok does not", () => {
    assert.equal(recogniserHintKey({ status: "ok" }), null);
    assert.equal(recogniserHintKey({ status: "retake" }), "retake");
    assert.equal(recogniserHintKey({ status: "unavailable" }), "unavailable");
    assert.equal(recogniserHintKey(null), null);
  });
});
