import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clinicProviderPolicy } from "./provider-policy";

describe("clinicProviderPolicy (E09 / ADR-109)", () => {
  it("standalone CLINIC keeps CR-01 path free of marketplace activation under fixture verification", () => {
    const p = clinicProviderPolicy({
      edition: "CLINIC",
      marketCode: "EG",
      kiorexConnectStatus: "STANDALONE",
      clinicCount: 1,
      doctorVerified: true,
      agreementsSigned: false,
      subscriptionReady: true,
    });
    assert.equal(p.vertical, "CLINIC");
    assert.equal(p.operatingMode, "KIORLY_STANDALONE");
    assert.equal(p.productionVerificationRequired, true);
    assert.equal(p.straightThroughEligible, false);
    assert.equal(p.activationGates.marketplaceParticipation, false);
    assert.ok(p.credentials.some((c) => c.registry === "EMS"));
  });

  it("NURSE + connect intent uses COMBINED mode and still forces manual review", () => {
    const p = clinicProviderPolicy({
      edition: "NURSE",
      marketCode: "EG",
      kiorexConnectStatus: "REQUESTED",
      clinicCount: 2,
      doctorVerified: true,
      agreementsSigned: true,
      subscriptionReady: true,
    });
    assert.equal(p.vertical, "NURSE");
    assert.equal(p.organizationType, "MULTI_BRANCH");
    assert.equal(p.operatingMode, "COMBINED");
    assert.equal(p.risk.forceManualReview, true);
    assert.equal(p.activationGates.marketplaceParticipation, false);
  });
});
