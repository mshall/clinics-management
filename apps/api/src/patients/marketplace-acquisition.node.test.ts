import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FLAG_CATALOGUE } from "@kiorex/contracts";
import { patientMarketplaceAcquisition as pma } from "@kiorex/engines";
import {
  MARKETPLACE_ACQUISITION_FLAG,
  MarketplaceAcquisitionService,
} from "./marketplace-acquisition.service";

describe("marketplace acquisition Clinic adapter (ADR-110)", () => {
  it("flag key matches contracts 1.79 launch-locked catalogue", () => {
    assert.equal(MARKETPLACE_ACQUISITION_FLAG, "patients.marketplace_acquisition");
    const row = FLAG_CATALOGUE.find((f) => f.key === MARKETPLACE_ACQUISITION_FLAG);
    assert.ok(row);
    assert.equal(row.product, "kiorly-clinic");
    assert.equal(row.launchLocked, true);
    assert.equal(row.class, "Launch-locked");
  });

  it("engines patientMarketplaceAcquisition is available and defaults disabled", () => {
    assert.equal(typeof pma.evaluateAcquisitionEligibility, "function");
    const r = pma.evaluateAcquisitionEligibility({
      config: pma.DEFAULT_ACQUISITION_CONFIG,
      marketCode: "EG",
      vertical: "CLINIC",
      contactVerified: true,
      messagingConsentForInviteChannel: true,
      priorInvitationCount: 0,
      patientOptedOut: false,
      alreadyLinkedToKiorex: false,
    });
    assert.equal(r.eligible, false);
    assert.ok(r.reasons.includes("ACQUISITION_DISABLED"));
  });

  it("evaluateQuietly returns null when the launch-locked flag is OFF (no invitations)", async () => {
    const flags = { isEnabled: async () => false };
    const prisma = {
      messagingConsent: { count: async () => {
        throw new Error("must not query consent when flag OFF");
      } },
      auditLog: { count: async () => 0, create: async () => {
        throw new Error("must not write audit when flag OFF");
      } },
    };
    const svc = new MarketplaceAcquisitionService(flags as never, prisma as never);
    const out = await svc.evaluateQuietly({
      tenantId: "t1",
      patientId: "p1",
      phoneVerified: true,
    });
    assert.equal(out, null);
  });

  it("afterLocalRegistration never throws when evaluate fails (fail-open for care)", async () => {
    const flags = {
      isEnabled: async () => {
        throw new Error("flags down");
      },
    };
    const svc = new MarketplaceAcquisitionService(flags as never, {} as never);
    assert.doesNotThrow(() => {
      svc.afterLocalRegistration({ tenantId: "t1", patientId: "p1" });
    });
    await new Promise((r) => setTimeout(r, 20));
  });

  it("mintActivationClaimQuietly returns null when flag OFF and never sends", async () => {
    const flags = { isEnabled: async () => false };
    const svc = new MarketplaceAcquisitionService(flags as never, {} as never);
    const out = await svc.mintActivationClaimQuietly({
      tenantId: "t1",
      patientId: "p1",
      providerDisplayName: "Nile Clinic",
      orgRefHash: "org_hash",
    });
    assert.equal(out, null);
  });

  it("engines 0.16 can mint and verify a PHI-free activation claim", () => {
    const secret = "clinic-unit-activation-secret!";
    const token = pma.mintActivationClaim(secret, {
      jti: "jti_clinic_1",
      exp: Math.floor(Date.now() / 1000) + 600,
      providerDisplayName: "Nile Clinic",
      vertical: "CLINIC",
      marketCode: "EG",
      orgRef: "org_hash",
    });
    const v = pma.verifyActivationClaim(secret, token);
    assert.equal(v.ok, true);
    assert.equal(pma.activationLandingView(v, false).status, "FEATURE_DISABLED");
  });
});
