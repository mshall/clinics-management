import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { radiologyReferralsAr, radiologyReferralsEn } from "./radiology-referrals-strings";

const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => keys(v, p ? `${p}.${k}` : k)) : [p]);
const get = (o: unknown, k: string) => k.split(".").reduce((a: unknown, x) => (a as Record<string, unknown>)[x], o) as string;

describe("radiology referral EN/AR strings", () => {
  it("have the same keys in both languages", () => {
    assert.deepEqual(keys(radiologyReferralsAr).sort(), keys(radiologyReferralsEn).sort());
  });
  it("Arabic values are really Arabic and interpolation placeholders match", () => {
    for (const k of keys(radiologyReferralsEn)) {
      const en = get(radiologyReferralsEn, k);
      const ar = get(radiologyReferralsAr, k);
      assert.ok(/[؀-ۿ]/.test(ar), `${k} has no Arabic letters`);
      assert.deepEqual((ar.match(/\{\{\w+\}\}/g) ?? []).sort(), (en.match(/\{\{\w+\}\}/g) ?? []).sort(), `${k} placeholders differ`);
    }
  });
  it("every closed modality, priority and cancel reason the API accepts has a label; every mapped API error has a message", () => {
    for (const m of ["XR", "US", "CT", "MR", "MG", "DX", "NM", "PT", "FL", "BMD", "OPG", "CBCT", "CEPH", "OTHER"]) assert.ok((radiologyReferralsEn.modality as Record<string, string>)[m] && (radiologyReferralsAr.modality as Record<string, string>)[m], m);
    for (const c of ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "DUPLICATE", "OTHER"]) assert.ok((radiologyReferralsEn.cancel.codes as Record<string, string>)[c] && (radiologyReferralsAr.cancel.codes as Record<string, string>)[c], c);
    for (const c of ["PRACTITIONER_NOT_VERIFIED", "RADIOLOGY_REFERRAL_NO_CONSENT", "RADIOLOGY_REFERRAL_DUPLICATE", "RADIOLOGY_REFERRAL_NOT_OWNER", "RADIOLOGY_REFERRAL_NOT_ISSUED", "RADIOLOGY_REFERRAL_CANCELLED", "RADIOLOGY_REFERRAL_SAMPLE", "generic"]) {
      assert.ok((radiologyReferralsEn.errors as Record<string, string>)[c] && (radiologyReferralsAr.errors as Record<string, string>)[c], c);
    }
  });
  it("the attestation is never called a legal signature", () => {
    assert.match(radiologyReferralsEn.composer.trustNote, /not a legal signature/i);
    for (const bundle of [radiologyReferralsEn, radiologyReferralsAr]) assert.doesNotMatch(JSON.stringify(bundle), /digitally signed|electronically signed|e-?signature|توقيع إلكتروني/i);
  });
});
