/**
 * OB-22 (contracts 1.73.0 clinic.onboarding_provider_policy, launch-locked OFF): the ON-04 checklist is exactly as before the E09 change while the flag
 * is OFF. Parity: the OFF progress equals the ON progress with the provider-policy advice removed, and carries no new field; the document-reading route
 * answers 403 FEATURE_DISABLED. ON: the advice is present and the reading stays a fixture that never verifies.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { OnboardingController } from "./onboarding.controller";
import { OnboardingService } from "./onboarding.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
/** The progress fields ON-04 returned before the E09 change (3d06cf9d); OFF must return exactly these. */
const PRE_E09_KEYS = ["activatedAt", "activationJustAchieved", "allDone", "celebrateActivation", "completedAt", "dismissedAt", "edition", "entityCount", "primaryClinicId"];
const code = async (x: Promise<unknown> | unknown) => {
  try { await x; return "OK"; } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("OB-22 provider-policy strip and document reading behind clinic.onboarding_provider_policy", () => {
  let w: World, off: OnboardingService, on: OnboardingService, offCtl: OnboardingController, onCtl: OnboardingController;
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}ob`);
    const audit = new AuditService(p);
    const offFlags = (await buildKit(prisma, snapshotFor({ off: ["clinic.onboarding_provider_policy"] }))).flags;
    const onFlags = (await buildKit(prisma, snapshotFor({ gates: { "clinic.onboarding_provider_policy": true } }))).flags;
    off = new OnboardingService(p, audit, offFlags);
    on = new OnboardingService(p, audit, onFlags);
    offCtl = new OnboardingController(off, {} as never, offFlags);
    onCtl = new OnboardingController(on, {} as never, onFlags);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("parity: flag OFF returns the checklist exactly as before (no provider policy, no new field); ON only adds the advice", async () => {
    const a = (await off.getOrCreate(w.tenantId)) as unknown as Record<string, unknown>;
    const b = (await on.getOrCreate(w.tenantId)) as unknown as Record<string, unknown>;
    assert.equal("providerPolicy" in a, false, "no provider-policy advice while OFF");
    const { providerPolicy, ...rest } = b;
    assert.ok(providerPolicy, "the advice is there when ON");
    assert.deepEqual(a, rest, "OFF equals ON minus the advice");
    for (const k of PRE_E09_KEYS) assert.ok(k in a, `kept: ${k}`);
    assert.ok(!Object.keys(a).some((k) => /policy|marketCode|docIntel/i.test(k)), "no E09 field leaks into the OFF response");
  });

  it("document reading: 403 FEATURE_DISABLED while OFF; ON stays an advisory fixture that never verifies", async () => {
    const body = { documentRef: "d1", mimeType: "application/pdf", byteLength: 48000, label: "licence.pdf" };
    assert.equal(await code(offCtl.documentIntelligence(w.admin.jwt as JwtUser, body)), "FEATURE_DISABLED");
    const r = (await onCtl.documentIntelligence(w.admin.jwt as JwtUser, body)) as Record<string, unknown>;
    assert.ok(r && typeof r === "object");
    assert.notEqual(r.verified, true, "a fixture never verifies a credential");
  });
});
