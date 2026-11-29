import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRxQuantity, quantityChips, toWesternDigits } from "./rx-quantity-fields";

const q = (quantity = "", quantityUnit = "", refills = "") => parseRxQuantity({ quantity, quantityUnit, refills });

describe("eRx quantity and refills form rules (P1-7)", () => {
  it("empty means not stated: nothing is sent, nothing is derived", () => {
    assert.deepEqual(q(), { ok: true, payload: {} });
    assert.deepEqual(q("  ", "  ", " "), { ok: true, payload: {} });
  });
  it("accepts quantity, unit and refills as entered", () => {
    assert.deepEqual(q("21", "capsule", "2"), { ok: true, payload: { quantity: 21, quantityUnit: "capsule", refills: 2 } });
    assert.deepEqual(q("1", "", "0"), { ok: true, payload: { quantity: 1, refills: 0 } });
  });
  it("normalises Arabic-Indic and Persian digits to 0-9", () => {
    assert.equal(toWesternDigits("٢١ ۰۳"), "21 03");
    assert.deepEqual(q("٢١", "علبة", "٢"), { ok: true, payload: { quantity: 21, quantityUnit: "علبة", refills: 2 } });
  });
  it("rejects zero, negative, decimal, huge, text and out of range refills", () => {
    for (const bad of ["0", "-1", "1.5", "1e3", "100001", "abc", "١٢٣٤٥٦٧"]) assert.deepEqual(q(bad), { ok: false, errors: ["QUANTITY_INVALID"] }, bad);
    for (const bad of ["25", "-1", "1.5", "x"]) assert.deepEqual(q("1", "", bad), { ok: false, errors: ["REFILLS_INVALID"] }, bad);
    assert.deepEqual(q("1", "", "24"), { ok: true, payload: { quantity: 1, refills: 24 } });
    assert.deepEqual(q("100000"), { ok: true, payload: { quantity: 100000 } });
  });
  it("a unit needs a quantity and is limited to 40 characters", () => {
    assert.deepEqual(q("", "tablet"), { ok: false, errors: ["UNIT_WITHOUT_QUANTITY"] });
    assert.deepEqual(q("1", "x".repeat(41)), { ok: false, errors: ["UNIT_TOO_LONG"] });
    assert.deepEqual(q("1", "x".repeat(40)), { ok: true, payload: { quantity: 1, quantityUnit: "x".repeat(40) } });
  });
  it("collects every error at once", () => {
    assert.deepEqual(q("0", "", "99"), { ok: false, errors: ["QUANTITY_INVALID", "REFILLS_INVALID"] });
  });
  it("chips show only what was entered", () => {
    assert.deepEqual(quantityChips({}), {});
    assert.deepEqual(quantityChips({ quantity: 21, quantityUnit: "capsule", refills: 0 }), { quantity: "21 capsule" });
    assert.deepEqual(quantityChips({ quantity: 3, refills: 2 }), { quantity: "3", refills: 2 });
  });
});
