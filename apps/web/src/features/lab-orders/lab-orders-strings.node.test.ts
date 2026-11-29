import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { labOrdersAr, labOrdersEn } from "./lab-orders-strings";

const keys = (o: unknown, p = ""): string[] =>
  o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => keys(v, p ? `${p}.${k}` : k)) : [p];

describe("lab orders EN/AR strings", () => {
  it("have the same keys in both languages", () => {
    assert.deepEqual(keys(labOrdersAr).sort(), keys(labOrdersEn).sort());
  });
  it("Arabic values are really Arabic (not copied English) and interpolation placeholders match", () => {
    const en = Object.fromEntries(keys(labOrdersEn).map((k) => [k, k.split(".").reduce((a: unknown, x) => (a as Record<string, unknown>)[x], labOrdersEn as unknown) as string]));
    const ar = Object.fromEntries(keys(labOrdersAr).map((k) => [k, k.split(".").reduce((a: unknown, x) => (a as Record<string, unknown>)[x], labOrdersAr as unknown) as string]));
    for (const k of Object.keys(en)) {
      assert.ok(/[؀-ۿ]/.test(ar[k]!), `${k} has no Arabic letters`);
      assert.deepEqual((ar[k]!.match(/\{\{\w+\}\}/g) ?? []).sort(), (en[k]!.match(/\{\{\w+\}\}/g) ?? []).sort(), `${k} placeholders differ`);
    }
  });
  it("every API error code the UI maps has a message", () => {
    for (const c of ["PRACTITIONER_NOT_VERIFIED", "LAB_ORDER_NO_CONSENT", "LAB_TEST_RESTRICTED", "LAB_ORDER_DUPLICATE", "LAB_ORDER_HAS_RESULTS", "LAB_ORDER_NOT_OWNER", "LAB_NOT_ELIGIBLE", "LAB_ORDER_SAMPLE", "generic"]) {
      assert.ok((labOrdersEn.errors as Record<string, string>)[c]);
      assert.ok((labOrdersAr.errors as Record<string, string>)[c]);
    }
  });
});
