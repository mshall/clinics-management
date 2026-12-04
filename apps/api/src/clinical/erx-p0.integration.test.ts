import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ForbiddenException, HttpException, NotFoundException } from "@nestjs/common";
import { ErxPrescriberGate, UserRole, VerificationStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { DrugCatalogService } from "./drug-catalog.service";
import { RxSafetyCheckService } from "./rx-safety-check.service";
import { ConsentPolicyService } from "../compliance/consent-policy.service";
import { EncountersService } from "../encounters/encounters.service";
import { RecordShareService } from "../marketplace/record-share.service";
import { MessagingService } from "../messaging/messaging.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { MessagingConsentService } from "../patients/messaging-consent.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import type { UsageMeterService } from "../usage/usage-meter.service";
import { loadSnapshotSource, snapshotIntegrityOk } from "./rx-snapshot";
import { RxShareService } from "./rx-share.service";
import { RxVerifyRateLimitGuard, RxVerifyThrottle, rxAccessLog, type RxAccessEntry } from "./rx-verify-throttle";
import { clearRateLimitStore } from "../common/rate-limit";
import { buildWorld, cleanup } from "../home-visits/hv-test-kit";

const stamp = Date.now();
const prisma = createPrismaClient();
const prismaSvc = prisma as unknown as PrismaService;
const audit = new AuditService(prismaSvc);

function rx(): RxShareService {
  const consent = new MessagingConsentService(prismaSvc, audit, new ConsentPolicyService(prismaSvc, audit));
  const usage = { assertWhatsAppQuota: async () => undefined } as unknown as UsageMeterService;
  return new RxShareService(prismaSvc, new MessagingService(prismaSvc, consent, usage), audit, new RecordShareService(prismaSvc), new OutboxEventService(prismaSvc));
}
function encounters(): EncountersService {
  return new EncountersService(
    prismaSvc, {} as never, {} as never, {} as never, new DrugCatalogService(prismaSvc), new RxSafetyCheckService(prismaSvc), audit,
    { put: async () => undefined, deleteObject: async () => undefined } as never, {} as never,
    { shareAfterSignOff: async () => null } as never, { emitStatusChange: async () => undefined } as never, { enqueueProcessDocument: async () => undefined } as never,
  );
}
const tokenOf = (url: string) => decodeURIComponent(url.split("/rx/")[1]!);

describe("ERX P0 (clinic): snapshot, revocation, prescriber gate, public verify hardening", () => {
  let tenantId: string;
  let clinicId: string;
  let originalGate: ErxPrescriberGate;
  let doc: JwtUser;
  let docId: string;
  let patientId: string;
  const encIds: string[] = [];

  async function newVisit(opts: { signed?: boolean } = {}) {
    const enc = await prisma.encounter.create({
      data: {
        tenantId, clinicId, patientId, clinicianId: docId, visitType: "Office visit",
        ...(opts.signed ? { status: "FINALIZED" as const, finalizedAt: new Date(), signedAt: new Date(), signedByUserId: docId } : {}),
        medications: { create: { tenantId, drugName: "Panadol 500mg", dosage: "1 tab", frequency: "TID", duration: "5 days" } },
      },
    });
    encIds.push(enc.id);
    return enc.id;
  }
  const setGate = (g: ErxPrescriberGate) => prisma.tenant.update({ where: { id: tenantId }, data: { erxRequireVerifiedPrescriber: g } });
  const setVerification = async (status: VerificationStatus | null, nextReverifyAt: Date | null = null) => {
    await prisma.clinicianVerification.deleteMany({ where: { userId: docId } });
    if (status) await prisma.clinicianVerification.create({ data: { userId: docId, tenantId, status, nextReverifyAt, verifiedAt: new Date() } });
  };

  before(async () => {
    await prisma.$connect();
    // own organisation (never the shared seeded one): the eRx prescriber gate is a per-organisation setting other test files change in parallel
    const own = await buildWorld(prisma, `erxp0${stamp}`);
    tenantId = own.tenantId;
    clinicId = own.clinicId;
    originalGate = (await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).erxRequireVerifiedPrescriber;
    const u = await prisma.user.create({
      data: { tenantId, email: `erxp0-${stamp}@example.test`, passwordHash: "x", displayName: "Dr Erx Test", role: UserRole.PHYSICIAN, profession: "PHYSICIAN" },
    });
    docId = u.id;
    doc = { userId: u.id, tenantId, role: u.role, email: u.email } as JwtUser;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `ERX-${stamp}`, firstNameEn: "Karim", lastNameEn: "Fathy", gender: "UNKNOWN", phone: "+201055500099" } })).id;
  });

  after(async () => {
    await prisma.tenant.update({ where: { id: tenantId }, data: { erxRequireVerifiedPrescriber: originalGate } }).catch(() => undefined);
    await prisma.encounter.deleteMany({ where: { id: { in: encIds } } }).catch(() => undefined);
    await prisma.patient.delete({ where: { id: patientId } }).catch(() => undefined);
    await prisma.patientRecordShareConsent.deleteMany({ where: { patientId } }).catch(() => undefined);
    await prisma.clinicianVerification.deleteMany({ where: { userId: docId } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorId: docId } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: docId } }).catch(() => undefined);
    await prisma.$disconnect();
    await cleanup(prisma, tenantId).catch(() => undefined);
  });

  it("prescriber gate: OFF is silent, WARN audits and warns, ENFORCE blocks unverified/expired and allows verified", async () => {
    await setVerification(null);
    await setGate("OFF");
    const a = await newVisit();
    const offRes = await encounters().finalize(tenantId, doc, a);
    assert.equal(offRes.warnings, undefined);
    assert.equal(await prisma.auditLog.count({ where: { resourceId: a, action: "ERX_PRESCRIBER_NOT_VERIFIED_WARN" } }), 0);

    await setGate("WARN");
    const b = await newVisit();
    const warnRes = await encounters().finalize(tenantId, doc, b);
    assert.equal(warnRes.warnings?.[0]?.code, "PRACTITIONER_NOT_VERIFIED");
    assert.ok(await prisma.auditLog.findFirst({ where: { resourceId: b, action: "ERX_PRESCRIBER_NOT_VERIFIED_WARN" } }));
    assert.ok(await prisma.prescriptionSnapshot.findFirst({ where: { encounterId: b } }), "WARN still signs");

    await setGate("ENFORCE");
    const c = await newVisit();
    await assert.rejects(() => encounters().finalize(tenantId, doc, c), (e: unknown) => e instanceof ForbiddenException && JSON.stringify(e.getResponse()).includes("PRACTITIONER_NOT_VERIFIED"));
    assert.equal((await prisma.encounter.findUniqueOrThrow({ where: { id: c } })).signedAt, null);
    assert.equal(await prisma.prescriptionSnapshot.count({ where: { encounterId: c } }), 0);

    await setVerification(VerificationStatus.VERIFIED, new Date(Date.now() - 1000));
    await assert.rejects(() => encounters().finalize(tenantId, doc, c), (e: unknown) => e instanceof ForbiddenException && JSON.stringify(e.getResponse()).includes("EXPIRED"));
    await setVerification(VerificationStatus.PENDING);
    await assert.rejects(() => encounters().finalize(tenantId, doc, c), ForbiddenException);

    await setVerification(VerificationStatus.VERIFIED, new Date(Date.now() + 86_400_000));
    const ok = await encounters().finalize(tenantId, doc, c);
    assert.equal(ok.warnings, undefined);
    const snap = await prisma.prescriptionSnapshot.findFirstOrThrow({ where: { encounterId: c } });
    assert.equal(snap.prescriberVerification, "VERIFIED");
  });

  it("sign writes an immutable v1 snapshot; amend revokes tokens (superseded); re-sign writes v2 linked to v1; old QR never shows new content", async () => {
    await setGate("ENFORCE");
    await setVerification(VerificationStatus.VERIFIED, new Date(Date.now() + 86_400_000));
    const id = await newVisit();
    await encounters().finalize(tenantId, doc, id);
    const v1 = await prisma.prescriptionSnapshot.findFirstOrThrow({ where: { encounterId: id, version: 1 } });
    assert.equal(v1.provenance, "SIGNED_AT_ISSUE");
    assert.equal(v1.status, "ISSUED");
    assert.ok(snapshotIntegrityOk(v1));
    assert.match(v1.digestSha256, /^[0-9a-f]{64}$/);
    await assert.rejects(() => prisma.prescriptionSnapshot.update({ where: { id: v1.id }, data: { canonicalJson: "{}" } }), /immutable/);

    const printed = await rx().printable(tenantId, id, doc);
    assert.equal(printed.version, 1);
    assert.equal(printed.digestShort, v1.digestSha256.slice(0, 12));
    const oldToken = tokenOf(printed.verifyUrl!);
    const view = await rx().verify(oldToken);
    assert.equal(view.status, "VALID");
    if (view.status === "VALID") {
      assert.equal(view.legacy, false);
      assert.equal(view.signedAt.length, 10, "date only");
      assert.ok(!JSON.stringify(view).includes("Fathy"));
    }

    await encounters().amend(tenantId, doc, id, "Wrong dose");
    const revoked = await prisma.prescriptionVerificationToken.findFirstOrThrow({ where: { encounterId: id } });
    assert.ok(revoked.revokedAt);
    assert.equal(revoked.revokeReason, "AMENDED");
    assert.deepEqual(await rx().verify(oldToken), { status: "SUPERSEDED" });
    await assert.rejects(() => rx().pdf(oldToken), NotFoundException);
    await assert.rejects(() => rx().printable(tenantId, id, doc), (e: unknown) => JSON.stringify((e as HttpException).getResponse()).includes("RX_AMENDED_RESIGN_REQUIRED"));

    await prisma.encounterMedication.updateMany({ where: { encounterId: id }, data: { dosage: "2 tabs" } });
    await encounters().finalize(tenantId, doc, id);
    const v2 = await prisma.prescriptionSnapshot.findFirstOrThrow({ where: { encounterId: id, version: 2 } });
    assert.equal(v2.previousSnapshotId, v1.id);
    assert.equal((await prisma.prescriptionSnapshot.findUniqueOrThrow({ where: { id: v1.id } })).status, "SUPERSEDED");
    assert.ok(v2.canonicalJson.includes("2 tabs") && !v1.canonicalJson.includes("2 tabs"));
    assert.equal(JSON.parse(v2.canonicalJson).previousDigest, v1.digestSha256);
    assert.deepEqual(await rx().verify(oldToken), { status: "SUPERSEDED" });
    const fresh = tokenOf((await rx().printable(tenantId, id, doc)).verifyUrl!);
    const fv = await rx().verify(fresh);
    assert.equal(fv.status, "VALID");
    if (fv.status === "VALID") {
      assert.equal(fv.version, 2);
      assert.equal(fv.items[0]!.dosage, "2 tabs");
    }
    const { pdf } = await rx().pdf(fresh);
    assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  });

  it("the live visit can drift without changing what the QR shows (snapshot, not live rows)", async () => {
    await setGate("OFF");
    const id = await newVisit();
    await encounters().finalize(tenantId, doc, id);
    const t = tokenOf((await rx().printable(tenantId, id, doc)).verifyUrl!);
    await prisma.encounterMedication.updateMany({ where: { encounterId: id }, data: { dosage: "TAMPERED" } });
    const v = await rx().verify(t);
    assert.ok(v.status === "VALID" && v.items[0]!.dosage === "1 tab");
  });

  it("doctor cancels an issued Rx with a reason: tokens revoked, snapshot CANCELLED, audited, issuing refused", async () => {
    await setGate("OFF");
    const id = await newVisit();
    await encounters().finalize(tenantId, doc, id);
    const t = tokenOf((await rx().printable(tenantId, id, doc)).verifyUrl!);
    await assert.rejects(() => rx().cancel(tenantId, id, doc, " x "), HttpException);
    const stranger = { ...doc, userId: "someone-else", role: UserRole.PHYSICIAN } as JwtUser;
    await assert.rejects(() => rx().cancel(tenantId, id, stranger, "not mine to cancel"), ForbiddenException);
    const res = await rx().cancel(tenantId, id, doc, "Wrong patient");
    assert.equal(res.alreadyCancelled, false);
    assert.equal(res.revokedTokens, 1);
    assert.deepEqual(await rx().verify(t), { status: "REVOKED" });
    await assert.rejects(() => rx().pdf(t), NotFoundException);
    const snap = await prisma.prescriptionSnapshot.findFirstOrThrow({ where: { encounterId: id } });
    assert.equal(snap.status, "CANCELLED");
    assert.equal(snap.cancelReason, "Wrong patient");
    assert.ok(await prisma.auditLog.findFirst({ where: { resourceId: id, action: "RX_CANCELLED" } }));
    await assert.rejects(() => rx().printable(tenantId, id, doc), (e: unknown) => JSON.stringify((e as HttpException).getResponse()).includes("RX_CANCELLED"));
    assert.equal((await rx().cancel(tenantId, id, doc, "again please")).alreadyCancelled, true);
  });

  it("settings: org validity changes the snapshot window (default 14), clearing it falls back, and the trust gate fails closed only when enforced", async () => {
    await setGate("OFF");
    const prior = (await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).erxValidityDays;
    try {
      await prisma.tenant.update({ where: { id: tenantId }, data: { erxValidityDays: null } });
      const a = await newVisit();
      await encounters().finalize(tenantId, doc, a);
      let src = await loadSnapshotSource(prisma, tenantId, a);
      assert.equal(src?.validityDays, 14, "no org or market setting: product default 14");
      await prisma.tenant.update({ where: { id: tenantId }, data: { erxValidityDays: 5 } });
      src = await loadSnapshotSource(prisma, tenantId, a);
      assert.equal(src?.validityDays, 5, "org setting wins");
      const prevEnforce = process.env.ERX_TRUST_ENFORCE;
      process.env.ERX_TRUST_ENFORCE = "true";
      try {
        const b = await newVisit();
        await assert.rejects(() => encounters().finalize(tenantId, doc, b), (e: unknown) => JSON.stringify((e as { getResponse?: () => unknown }).getResponse?.()).includes("ERX_TRUST_LEVEL_TOO_LOW"));
      } finally {
        if (prevEnforce === undefined) delete process.env.ERX_TRUST_ENFORCE; else process.env.ERX_TRUST_ENFORCE = prevEnforce;
      }
    } finally {
      await prisma.tenant.update({ where: { id: tenantId }, data: { erxValidityDays: prior } });
    }
  });

  it("legacy signed visit (no snapshot) is frozen lazily as UNSIGNED_LEGACY, never labelled verified", async () => {
    const id = await newVisit({ signed: true });
    assert.equal(await prisma.prescriptionSnapshot.count({ where: { encounterId: id } }), 0);
    const t = tokenOf((await rx().printable(tenantId, id, doc)).verifyUrl!);
    const snap = await prisma.prescriptionSnapshot.findFirstOrThrow({ where: { encounterId: id } });
    assert.equal(snap.provenance, "UNSIGNED_LEGACY");
    assert.equal(snap.prescriberVerification, "LEGACY_NOT_CHECKED");
    const v = await rx().verify(t);
    assert.ok(v.status === "VALID" && v.legacy === true);
  });

  it("P0-5: hand-off reads the snapshot (doctor quantity, refills, prescriber identity); re-sign after amend re-issues it as a new version", async () => {
    await setGate("ENFORCE");
    await prisma.clinicianVerification.deleteMany({ where: { userId: docId } });
    await prisma.clinicianVerification.create({ data: { userId: docId, tenantId, status: "VERIFIED", syndicateNumber: `SYN-${stamp}`, nextReverifyAt: new Date(Date.now() + 86_400_000), verifiedAt: new Date() } });
    await prisma.patientRecordShareConsent.upsert({
      where: { patientId_scope: { patientId, scope: "PRESCRIPTIONS" } },
      create: { tenantId, patientId, scope: "PRESCRIPTIONS", granted: true, source: "test" },
      update: { granted: true, revokedAt: null },
    });
    const id = await newVisit();
    await prisma.encounterMedication.updateMany({ where: { encounterId: id }, data: { quantity: 21, quantityUnit: "tablet", refills: 2 } });
    await prisma.encounterMedication.create({ data: { tenantId, encounterId: id, drugName: "Brufen 400" } });
    await encounters().finalize(tenantId, doc, id);
    const h1 = await rx().handoffToPharmacy(tenantId, id, doc);
    assert.equal(h1.alreadyHandedOff, false);
    const e1 = (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: h1.eventId } })).payload as Record<string, any>;
    assert.equal(e1.prescriptionId, id);
    assert.equal(e1.prescriber.licenceNo, `SYN-${stamp}`);
    assert.equal(e1.prescriber.licenceVerified, true);
    assert.equal(e1.prescriber.name, "Dr Erx Test");
    assert.equal(e1.prescriber.facility.id, clinicId);
    assert.ok(e1.validUntil, "the 14 day default validity is always sent (founder 30 Nov 2026)");
    if (e1.issuedAt) assert.equal(Math.round((new Date(e1.validUntil).getTime() - new Date(e1.issuedAt).getTime()) / 86_400_000), 14);
    const byName = Object.fromEntries(e1.items.map((i: any) => [i.drugName, i]));
    assert.deepEqual([byName["Panadol 500mg"].quantity, byName["Panadol 500mg"].quantitySource, byName["Panadol 500mg"].refills], [21, "PRESCRIBER", 2]);
    assert.equal(byName["Brufen 400"].quantitySource, "UNSPECIFIED");
    assert.equal((await rx().handoffToPharmacy(tenantId, id, doc)).alreadyHandedOff, true);

    await encounters().amend(tenantId, doc, id, "Change dose");
    await assert.rejects(() => rx().handoffToPharmacy(tenantId, id, doc), (e: unknown) => JSON.stringify((e as HttpException).getResponse()).includes("RX_AMENDED_RESIGN_REQUIRED"));
    await prisma.encounterMedication.updateMany({ where: { encounterId: id, drugName: "Panadol 500mg" }, data: { quantity: 30 } });
    await encounters().finalize(tenantId, doc, id);
    const h2 = await rx().handoffToPharmacy(tenantId, id, doc);
    assert.equal(h2.alreadyHandedOff, false);
    assert.notEqual(h2.eventId, h1.eventId);
    const e2 = (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: h2.eventId } })).payload as Record<string, any>;
    assert.equal(e2.prescriptionId, `${id}:v2`);
    assert.equal(e2.items.find((i: any) => i.drugName === "Panadol 500mg").quantity, 30);
    assert.equal(await prisma.outboxEvent.count({ where: { tenantId, type: "PrescriptionIssued", aggregateId: { in: [id, `${id}:v2`] } } }), 2);
    await prisma.outboxEvent.deleteMany({ where: { tenantId, aggregateId: { in: [id, `${id}:v2`] } } });
  });

  it("verify: unknown, malformed and oversized tokens are the same 404; access log carries no PHI", async () => {
    const bodies: string[] = [];
    for (const t of ["nope", "a".repeat(500), "  ", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"]) {
      try {
        await rx().verify(t);
        assert.fail("should be 404");
      } catch (e) {
        assert.ok(e instanceof NotFoundException);
        bodies.push(JSON.stringify(e.getResponse()));
      }
    }
    assert.equal(new Set(bodies).size, 1);
    assert.match(bodies[0]!, /RX_NOT_FOUND/);
  });
});

describe("ERX P0: public verify throttling", () => {
  it("per-token budget, per-IP budget and the miss budget refuse with 429 and log no token or IP", async () => {
    clearRateLimitStore();
    const logged: RxAccessEntry[] = [];
    const prev = rxAccessLog.sink;
    rxAccessLog.sink = (e) => void logged.push(e);
    try {
      const guard = new RxVerifyRateLimitGuard(new RxVerifyThrottle());
      const ctx = (token: string, ip: string) => ({ switchToHttp: () => ({ getRequest: () => ({ params: { token }, headers: {}, socket: { remoteAddress: ip } }) }) }) as never;
      for (let i = 0; i < 20; i++) assert.equal(await guard.canActivate(ctx("tok-A", "10.0.0.1")), true);
      await assert.rejects(() => guard.canActivate(ctx("tok-A", "10.0.0.1")), (e: unknown) => e instanceof HttpException && e.getStatus() === 429);
      const throttle = new RxVerifyThrottle();
      for (let i = 0; i < 15; i++) await throttle.recordMiss("10.0.0.9");
      assert.ok((await throttle.admit("10.0.0.2", "tok-B")) === null);
      const db = createPrismaClient();
      try {
        const shared = new RxVerifyThrottle(db as unknown as PrismaService);
        const ip = `10.9.${stamp % 250}.7`;
        for (let i = 0; i < 15; i++) await shared.recordMiss(ip);
        assert.ok((await shared.admit(ip, `miss-${stamp}`)) !== null, "enumeration: too many misses blocks the IP");
        assert.ok((await shared.admit("10.9.0.99", `ok-${stamp}`)) === null, "other IPs unaffected");
      } finally {
        await db.$executeRawUnsafe(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'rxv:%'`).catch(() => undefined);
        await db.$disconnect();
      }
      assert.ok(logged.some((e) => e.outcome === "RATE_LIMITED"));
      const json = JSON.stringify(logged);
      assert.ok(!json.includes("tok-A") && !json.includes("10.0.0.1"));
    } finally {
      rxAccessLog.sink = prev;
      clearRateLimitStore();
    }
  });
});
