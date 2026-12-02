/**
 * E16 Prescription engine, claims and fail-safe defaults (Phase 0 estimate-engine test pass). Founder rules: eRx never claims legal validity or
 * national integration, an HMAC/KMS attestation is never presented as a legally recognised signature, controlled drugs are never eligible,
 * and everything is off until configured. Pure and offline.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { decideRxTrust, erxTrustEnforced, signatureKindFromEnv } from "./erx-policy";
import { prescriptionPdfSections, printedRxItem, toVerificationView, type PrintedRx } from "./rx-print";

const printed: PrintedRx = {
  encounterId: "enc1", clinicNameEn: "Nile Clinic", clinicNameAr: "عيادة النيل", doctorName: "Dr. Mona Adel", patientName: "Ahmed Samir Hassan", signedAt: "2026-11-18T10:00:00.000Z",
  items: [printedRxItem({ drugName: "Augmentin 1g", dosage: "1 tab", frequency: "twice daily", duration: "7 days", instructions: "after meals", drugProduct: { brandNameEn: "Augmentin", strength: "1 g", defaultSigAr: null, ingredients: [{ ingredient: { nameEn: "Amoxicillin" } }] } })],
  verifyUrl: "https://app.test/rx/abc", version: 1, digestShort: "abcdef123456",
};

// Words that would assert legal force or national integration. A neutral "verify" or "digest" is fine; these are not.
const FORBIDDEN = [/legally\s+(valid|binding|recogni[sz]ed)/i, /legal(ly)?\s+signature/i, /valid under/i, /national\s+e-?rx/i, /ministry[^.]{0,40}(approved|recogni[sz]ed|integrated)/i, /ملزم قانون/, /معتمد من وزارة/, /توقيع قانوني معتمد/];

describe("E16 outputs never claim legal validity", () => {
  it("printed PDF text (both languages) and the public verification view contain no legal-force claim", () => {
    const blob = JSON.stringify(prescriptionPdfSections(printed)) + JSON.stringify(toVerificationView(printed, new Date("2026-12-18")));
    for (const re of FORBIDDEN) assert.doesNotMatch(blob, re, `claim found: ${re}`);
  });

  it("the verification view discloses no more than the printed prescription and shows initials, not the patient's name", () => {
    const v = toVerificationView(printed, new Date("2026-12-18")) as Record<string, unknown>;
    assert.equal(v.status, "VALID");
    assert.doesNotMatch(JSON.stringify(v), /Ahmed Samir Hassan/);
    assert.ok(!("patientName" in v) && !("encounterId" in v), "verification leaks internal fields");
  });

  it("no eRx source file or locale string asserts legal validity or national integration", () => {
    const here = __dirname;
    const files = readdirSync(here).filter((f) => /(rx|erx).*\.ts$/.test(f) && !/\.test\.ts$/.test(f)).map((f) => join(here, f));
    const locales = join(here, "../../../web/src/locales");
    try { for (const f of readdirSync(locales)) if (f.endsWith(".json") && statSync(join(locales, f)).isFile()) files.push(join(locales, f)); } catch { /* web not present in a trimmed checkout */ }
    assert.ok(files.length >= 5, "scan found too few files");
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const re of FORBIDDEN) assert.doesNotMatch(text, re, `${f}: ${re}`);
    }
  });
});

describe("E16 fail-safe defaults", () => {
  it("nothing is signed, nothing is enforced, and no signer can report a national or legally recognised signature", () => {
    assert.equal(erxTrustEnforced({}), false);
    assert.equal(signatureKindFromEnv({}), "NONE");
    for (const v of ["aws-kms", "huawei-kms", "local-dev", "off", "", "national", "NATIONAL", "mohap", "x"]) assert.notEqual(signatureKindFromEnv({ ERX_SIGNER: v }), "NATIONAL", v);
  });

  it("a controlled or unclassified drug is never allowed once enforcement is on, whatever the market pack or signer says", () => {
    const env = { ERX_TRUST_ENFORCE: "1", ERX_SIGNER: "aws-kms" };
    for (const drugClass of ["CONTROLLED", "controlled", "UNKNOWN", "", "weird"]) {
      assert.equal(decideRxTrust({ drugClass, env, market: "EG", clinicalConfig: { erxTrustPolicy: { default: { STANDARD: "L1" }, markets: { EG: { STANDARD: "L1" } } } } }).decision.allowed, false, drugClass);
    }
  });
});

import { assertNoControlledMedication, controlledMedicationBlockers, erxControlledIngredients, validateErxMarketSettings } from "./erx-policy";
describe("E16 controlled medication guard (pure)", () => {
  it("blocks by catalogue schedule, by ingredient and by deny-list name; 'not scheduled' words and absence do not block", () => {
    const m = (drugName: string, product?: { controlledSchedule?: string | null; ingredientNames?: string[] } | null) => ({ drugName, product });
    assert.equal(controlledMedicationBlockers([m("A", { controlledSchedule: "II" })], {}).length, 1);
    assert.equal(controlledMedicationBlockers([m("A", { controlledSchedule: "Narcotic" })], {}).length, 1);
    for (const none of ["none", "OTC", "Unscheduled", "", "false"]) assert.equal(controlledMedicationBlockers([m("A", { controlledSchedule: none })], {}).length, 0, none);
    assert.equal(controlledMedicationBlockers([m("Brand", { ingredientNames: ["Morphine Sulfate"] })], { erxControlledIngredients: ["morphine"] }).length, 1);
    assert.equal(controlledMedicationBlockers([m("Panadol"), m("Tramadol 50")], { erxControlledIngredients: ["TRAMADOL"] }).length, 1);
    assert.throws(() => assertNoControlledMedication([m("x", { controlledSchedule: "IV" })], undefined), /CONTROLLED_NOT_PERMITTED|Controlled/);
  });
  it("the list is a deny list only: junk, short entries and non-lists are ignored and nothing can switch the block off", () => {
    assert.deepEqual(erxControlledIngredients({ erxControlledIngredients: ["ab", "  Codeine ", 5, null] }), ["codeine"]);
    assert.deepEqual(erxControlledIngredients({ erxControlledIngredients: "codeine" }), []);
    assert.equal(controlledMedicationBlockers([{ drugName: "x", product: { controlledSchedule: "II" } }], { erxControlledIngredients: [], allowControlled: true, erxAllowControlled: true }).length, 1);
    assert.ok(validateErxMarketSettings({ erxControlledIngredients: "codeine" }).length);
    assert.deepEqual(validateErxMarketSettings({ erxControlledIngredients: ["codeine"] }), []);
  });
});
