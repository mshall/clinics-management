import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConflictException } from "@nestjs/common";
import { assertRxTrust, assertValiditySetting, decideRxTrust, erxTrustEnforced, resolveRxValidity, signatureKindFromEnv, validateErxMarketSettings } from "./erx-policy";

describe("eRx validity settings (default 14, founder 30 Nov 2026)", () => {
  it("org beats market beats the 14 day default", () => {
    assert.deepEqual(resolveRxValidity({}), { days: 14, source: "DEFAULT" });
    assert.deepEqual(resolveRxValidity({ clinicalConfig: { rxValidityDays: 30 } }), { days: 30, source: "MARKET" });
    assert.deepEqual(resolveRxValidity({ orgDays: 7, clinicalConfig: { rxValidityDays: 30 } }), { days: 7, source: "ORG" });
  });
  it("out-of-range or unreadable values never apply", () => {
    assert.equal(resolveRxValidity({ orgDays: 400, clinicalConfig: { rxValidityDays: 3650 } }).days, 14);
    assert.equal(resolveRxValidity({ orgDays: 0 }).days, 14);
    assert.equal(resolveRxValidity({ clinicalConfig: "garbage" }).days, 14);
  });
  it("setting input is bounded 1 to 90", () => {
    assert.equal(assertValiditySetting(90), 90);
    for (const bad of [0, 91, 1.5, "7", null, undefined]) assert.throws(() => assertValiditySetting(bad));
  });
  it("market pack validation rejects bad validity and trust policy (controlled is never configurable)", () => {
    assert.deepEqual(validateErxMarketSettings(undefined), []);
    assert.deepEqual(validateErxMarketSettings({ rxValidityDays: 30, erxTrustPolicy: { markets: { EG: { CHRONIC: "L3" } } } }), []);
    assert.ok(validateErxMarketSettings({ rxValidityDays: 200 }).length);
    assert.ok(validateErxMarketSettings({ erxTrustPolicy: { default: { CONTROLLED: "L1" } } }).length);
    assert.ok(validateErxMarketSettings({ erxTrustPolicy: { default: { STANDARD: "L0" } } }).length);
  });
});

describe("minimum signature trust level (D-1)", () => {
  it("is off by default and the signer flag maps to what it produces", () => {
    assert.equal(erxTrustEnforced({}), false);
    assert.equal(erxTrustEnforced({ ERX_TRUST_ENFORCE: "true" }), true);
    assert.equal(signatureKindFromEnv({}), "NONE");
    assert.equal(signatureKindFromEnv({ ERX_SIGNER: "aws-kms" }), "MANAGED_KEY");
    assert.equal(signatureKindFromEnv({ ERX_SIGNER: "huawei-kms" }), "MANAGED_KEY");
    assert.equal(signatureKindFromEnv({ ERX_SIGNER: "local-dev" }), "DEV_KEY");
    assert.equal(signatureKindFromEnv({ ERX_SIGNER: "nonsense" }), "NONE");
  });
  it("not enforced: never throws", () => {
    assert.doesNotThrow(() => assertRxTrust({ drugClass: "STANDARD", env: {} }));
  });
  it("enforced without a managed key fails closed (L1 token only is below the L2 default)", () => {
    assert.throws(() => assertRxTrust({ drugClass: "STANDARD", market: "EG", env: { ERX_TRUST_ENFORCE: "on" } }), (e: unknown) => e instanceof ConflictException && JSON.stringify((e as ConflictException).getResponse()).includes("ERX_TRUST_LEVEL_TOO_LOW"));
  });
  it("enforced with a managed key passes the default; a stricter market row needs more", () => {
    const env = { ERX_TRUST_ENFORCE: "1", ERX_SIGNER: "aws-kms" };
    assert.doesNotThrow(() => assertRxTrust({ drugClass: "STANDARD", market: "EG", env }));
    assert.throws(() => assertRxTrust({ drugClass: "STANDARD", market: "EG", clinicalConfig: { erxTrustPolicy: { markets: { EG: { STANDARD: "L3" } } } }, env }));
    assert.equal(decideRxTrust({ drugClass: "STANDARD", market: "AE", clinicalConfig: { erxTrustPolicy: { markets: { EG: { STANDARD: "L3" } } } }, env }).decision.allowed, true);
  });
  it("controlled and unknown classes are always denied when enforced", () => {
    const env = { ERX_TRUST_ENFORCE: "1", ERX_SIGNER: "aws-kms" };
    assert.throws(() => assertRxTrust({ drugClass: "CONTROLLED", env }));
    assert.throws(() => assertRxTrust({ drugClass: "WEIRD", env }));
  });
});
