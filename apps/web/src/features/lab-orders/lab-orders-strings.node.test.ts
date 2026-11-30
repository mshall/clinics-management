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
    for (const c of ["PRACTITIONER_NOT_VERIFIED", "LAB_ORDER_NO_CONSENT", "LAB_TEST_RESTRICTED", "LAB_ORDER_DUPLICATE", "LAB_ORDER_HAS_RESULTS", "LAB_ORDER_NOT_OWNER", "LAB_NOT_ELIGIBLE", "LAB_ORDER_SAMPLE", "LAB_TELEHEALTH_NOT_VISIT_DOCTOR", "LAB_TELEHEALTH_VISIT_NOT_HELD", "LAB_TELEHEALTH_NO_ENCOUNTER", "LAB_NOT_A_TELEHEALTH_VISIT", "LAB_PDF_NOT_CONFIGURED", "LAB_ORDER_NOT_ISSUED", "LAB_ORDER_EXPIRED", "LAB_ORDER_INTEGRITY", "LAB_POLICY_ADMIN_ONLY", "LAB_POLICY_OWNER_ONLY", "LAB_POLICY_ALLOW_REASON", "LAB_POLICY_REASON", "LAB_POLICY_DUPLICATE", "LOINC_FORMAT", "generic"]) {
      assert.ok((labOrdersEn.errors as Record<string, string>)[c]);
      assert.ok((labOrdersAr.errors as Record<string, string>)[c]);
    }
  });
  it("the order policy page and the video-visit entry have complete EN and AR text, and the PDF never calls the attestation a signature", () => {
    for (const k of ["policy.title", "policy.gate.ENFORCE", "policy.gate.WARN", "policy.gate.OFF", "policy.allowWarn", "policy.switchOffLoosen", "visit.title", "visit.note", "detail.pdf", "detail.tele"]) {
      const get = (o: unknown) => k.split(".").reduce((a: unknown, x) => (a as Record<string, unknown>)[x], o) as string;
      assert.ok(get(labOrdersEn) && get(labOrdersAr), k);
    }
    assert.match(labOrdersEn.verify.trust, /not a legal signature/i);
    for (const bundle of [labOrdersEn, labOrdersAr]) assert.doesNotMatch(JSON.stringify(bundle), /digitally signed|electronically signed|e-?signature|توقيع إلكتروني/i);
  });
});
