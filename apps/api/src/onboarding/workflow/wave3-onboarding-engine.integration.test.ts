/**
 * Wave 3 (contracts 1.74.0 clinic.onboarding_engine, launch-locked OFF) on a real database, own organisations:
 *  - OFF: no record, no summary, the ON-04 response is exactly today's (parity), today's eRx gate decides, invites carry nothing new;
 *  - ON: one engine record per organisation (the one state machine); the principal clinician's licence moves its tasks (VERIFIED only by a person),
 *    idempotently and safely under concurrent calls; a lapse marks the credential EXPIRED; another clinician never touches the organisation record;
 *  - credential-led restriction: a lapsed or rejected licence, or an invited clinician not verified yet, cannot prescribe; nothing else is blocked and
 *    a clinician who was never invited keeps today's gate;
 *  - staff invites: a clinical invite carries the credential requirement; accepting opens the clinician's licence verification.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole, VerificationStatus } from "@prisma/client";
import { AuditService } from "../../audit/audit.service";
import { applyPrescriberGate, CREDENTIAL_RESTRICTED } from "../../clinical/erx-prescriber-gate";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../../home-visits/hv-test-kit";
import { createPrismaClient } from "../../prisma/create-prisma-client";
import type { PrismaService } from "../../prisma/prisma.service";
import { hashInvitationToken, InvitationsService } from "../../users/invitations/invitations.service";
import { OnboardingService } from "../onboarding.service";
import { ClinicOnboardingWorkflowService } from "./clinic-onboarding-workflow.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const code = async (x: Promise<unknown>) => {
  try { await x; return "OK"; } catch (e) {
    const r = (e as { getResponse?: () => { errorCode?: string; code?: string } | string }).getResponse?.();
    return (typeof r === "object" && (r?.errorCode ?? r?.code)) || (e as { status?: number }).status || String(e);
  }
};

describe("wave 3: onboarding on the engine workflow (clinic.onboarding_engine)", () => {
  let w: World, wOff: World;
  let onFlags: Awaited<ReturnType<typeof buildKit>>["flags"], offFlags: typeof onFlags;
  let on: ClinicOnboardingWorkflowService, off: ClinicOnboardingWorkflowService;
  const rec = (tenantId: string) => prisma.providerOnboardingRecord.findUnique({ where: { tenantId } });
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}w3`);
    wOff = await buildWorld(prisma, `${suffix}w4`);
    for (const x of [w, wOff]) await prisma.user.update({ where: { id: x.admin.row.id }, data: { role: UserRole.PHYSICIAN } }); // the owner is the principal clinician
    onFlags = (await buildKit(prisma, snapshotFor({ gates: { "clinic.onboarding_engine": true } }))).flags;
    offFlags = (await buildKit(prisma, snapshotFor({ off: ["clinic.onboarding_engine"] }))).flags;
    on = new ClinicOnboardingWorkflowService(p, new AuditService(p), onFlags);
    off = new ClinicOnboardingWorkflowService(p, new AuditService(p), offFlags);
  });
  after(async () => {
    for (const x of [w, wOff]) await cleanup(prisma, x.tenantId);
    await prisma.$disconnect();
  });

  it("OFF: nothing is created; ON-04 is exactly today's (OFF equals ON without the application)", async () => {
    assert.equal(await off.summary(wOff.tenantId), null);
    await off.onPrincipalCredential(wOff.tenantId, wOff.admin.row.id, "SUBMITTED", { actorId: wOff.admin.row.id, eventRef: "x" });
    assert.equal(await rec(wOff.tenantId), null);
    const audit = new AuditService(p);
    const a = (await new OnboardingService(p, audit, offFlags, off).getOrCreate(wOff.tenantId)) as unknown as Record<string, unknown>;
    const b = (await new OnboardingService(p, audit, onFlags, on).getOrCreate(wOff.tenantId)) as unknown as Record<string, unknown>;
    assert.equal("application" in a, false);
    const { application, ...rest } = b;
    assert.ok(application, "ON adds the engine summary");
    assert.deepEqual(a, rest);
    await prisma.providerOnboardingRecord.deleteMany({ where: { tenantId: wOff.tenantId } });
  });

  it("ON: one record from the market policy; the principal's licence moves its tasks, verified only by the reviewer; idempotent; a lapse expires it", async () => {
    const s0 = (await on.summary(w.tenantId))!;
    assert.equal(s0.status, "DRAFT");
    assert.equal(s0.platformMirror, "MOCK");
    assert.ok(s0.tasks.some((t) => t.kind === "CREDENTIAL" && t.mandatory), "credential tasks from the pack");
    assert.equal(s0.gates.regulatedClinical, false, "gates stay closed (fixture verification, Kiorex facts absent)");
    await on.onPrincipalCredential(w.tenantId, w.admin.row.id, "SUBMITTED", { actorId: w.admin.row.id, eventRef: "prver:1:submit" });
    let r = (await rec(w.tenantId))!.recordJson as { status: string; tasks: Record<string, { kind: string; mandatory: boolean; status: string; verifiedBy?: { kind: string; ref: string } }>; revision: number };
    assert.equal(r.status, "SUBMITTED");
    const cred = Object.entries(r.tasks).find(([, t]) => t.kind === "CREDENTIAL" && t.mandatory)![0];
    assert.equal(r.tasks[cred]!.status, "SUBMITTED");
    const reviewer = w.clinician.row.id; // stands in for the platform reviewer (a person)
    await on.onPrincipalCredential(w.tenantId, w.admin.row.id, "VERIFIED", { actorId: reviewer, eventRef: "prver:1:approve" });
    r = (await rec(w.tenantId))!.recordJson as typeof r;
    assert.equal(r.tasks[cred]!.status, "VERIFIED");
    assert.deepEqual([r.tasks[cred]!.verifiedBy?.kind, r.tasks[cred]!.verifiedBy?.ref], ["PERSON", reviewer]);
    const rev = r.revision;
    await on.onPrincipalCredential(w.tenantId, w.admin.row.id, "VERIFIED", { actorId: reviewer, eventRef: "prver:1:approve" });
    assert.equal(((await rec(w.tenantId))!.recordJson as typeof r).revision, rev, "the same event applies once");
    await on.onPrincipalCredential(w.tenantId, w.clinician.row.id, "EXPIRED", { actorId: "system", eventRef: "prver:2:expire" });
    assert.equal(((await rec(w.tenantId))!.recordJson as typeof r).revision, rev, "another clinician never changes the organisation record");
    await on.onPrincipalCredential(w.tenantId, w.admin.row.id, "EXPIRED", { actorId: "system", eventRef: "prver:1:expire" });
    r = (await rec(w.tenantId))!.recordJson as typeof r;
    assert.equal(r.tasks[cred]!.status, "EXPIRED");
    assert.equal(await prisma.auditLog.count({ where: { tenantId: w.tenantId, action: "onboarding.workflow_failed" } }), 0);
  });

  it("concurrent changes are serialised by the revision (no lost update, no failure)", async () => {
    const before = ((await rec(w.tenantId))!.recordJson as { revision: number }).revision;
    await Promise.all([1, 2, 3].map((i) => on.onPrincipalCredential(w.tenantId, w.admin.row.id, "SUBMITTED", { actorId: w.admin.row.id, eventRef: `prver:c:${i}` })));
    const after = (await rec(w.tenantId))!;
    assert.ok(after.revision > before);
    assert.equal(after.revision, (after.recordJson as { revision: number }).revision);
    assert.equal(await prisma.auditLog.count({ where: { tenantId: w.tenantId, action: "onboarding.workflow_failed" } }), 0);
  });

  it("two API instances writing at once (no shared queue) still apply every change: the revision check plus backoff", async () => {
    const other = new ClinicOnboardingWorkflowService(p, new AuditService(p), onFlags);
    const before = ((await rec(w.tenantId))!.recordJson as { revision: number }).revision;
    await Promise.all([on, other, on, other].map((svc, i) => svc.onPrincipalCredential(w.tenantId, w.admin.row.id, "SUBMITTED", { actorId: w.admin.row.id, eventRef: `prver:x2:${i}` })));
    assert.ok(((await rec(w.tenantId))!.recordJson as { revision: number }).revision >= before);
    assert.equal(await prisma.auditLog.count({ where: { tenantId: w.tenantId, action: "onboarding.workflow_failed" } }), 0, "no change given up");
  });

  it("credential-led restriction: lapsed, rejected or invited-unverified clinicians cannot prescribe; others keep today's gate; OFF is today's", async () => {
    const deps = (flags?: typeof onFlags) => ({ prisma: p, audit: new AuditService(p), ...(flags ? { flags } : {}) });
    const sign = (userId: string, flags?: typeof onFlags) => code(applyPrescriberGate(deps(flags), { tenantId: w.tenantId, clinicId: w.clinicId, encounterId: "e1", prescriberUserId: userId, actorId: userId, action: "SIGN" }));
    const mk = async (label: string, status?: VerificationStatus, invited = false) => {
      const u = await prisma.user.create({ data: { tenantId: w.tenantId, email: `${label}${suffix}@x.test`, passwordHash: "x", role: UserRole.PHYSICIAN, displayName: label } });
      if (status) await prisma.clinicianVerification.create({ data: { userId: u.id, tenantId: w.tenantId, documentKeys: [], status } });
      if (invited) await prisma.invitation.create({ data: { tenantId: w.tenantId, phoneOrEmail: `${label}@x.test`, channel: "EMAIL", roles: [UserRole.PHYSICIAN], tokenHash: hashInvitationToken(`t-${label}-${suffix}`), expiresAt: new Date(Date.now() + 86_400_000), acceptedAt: new Date(), acceptedUserId: u.id, createdBy: w.admin.row.id } });
      return u.id;
    };
    const lapsed = await mk("lapsed", VerificationStatus.EXPIRED);
    const rejected = await mk("rejected", VerificationStatus.REJECTED);
    const invited = await mk("invited", VerificationStatus.UNVERIFIED, true);
    const legacy = await mk("legacy");
    assert.equal(await sign(lapsed, onFlags), CREDENTIAL_RESTRICTED);
    assert.equal(await sign(rejected, onFlags), CREDENTIAL_RESTRICTED);
    assert.equal(await sign(invited, onFlags), CREDENTIAL_RESTRICTED);
    assert.equal(await sign(legacy, onFlags), "OK", "never invited: today's gate (OFF here) decides");
    assert.equal(await sign(lapsed, offFlags), "OK", "flag OFF: today's gate");
    assert.equal(await sign(lapsed), "OK", "no flag service: today's gate");
  });

  it("staff invites: a clinical invite carries the credential requirement; accepting opens the licence verification; OFF unchanged", async () => {
    const invites = (flags: typeof onFlags) => new InvitationsService(p, { getLimit: async () => 99 } as never, {} as never, new AuditService(p), {} as never, flags);
    const req = (svc: InvitationsService, roles: UserRole[]) => (svc as unknown as { credentialRequirement(t: string, r: UserRole[]): Promise<unknown> }).credentialRequirement(w.tenantId, roles);
    assert.deepEqual(await req(invites(onFlags), [UserRole.PHYSICIAN]), { licenceRequired: true, withheldUntilVerified: ["clinical.prescribe", "marketplace.listing"] });
    assert.equal(await req(invites(onFlags), [UserRole.RECEPTIONIST]), null, "non-clinical roles: nothing");
    assert.equal(await req(invites(offFlags), [UserRole.PHYSICIAN]), null, "OFF: nothing");
    const raw = `accept-${suffix}`;
    await prisma.invitation.create({ data: { tenantId: w.tenantId, phoneOrEmail: `newdoc${suffix}@x.test`, channel: "EMAIL", roles: [UserRole.PHYSICIAN], tokenHash: hashInvitationToken(raw), expiresAt: new Date(Date.now() + 86_400_000), createdBy: w.admin.row.id } });
    const r = await invites(onFlags).accept(raw, { password: "longenough1" });
    assert.ok("credentialRequirement" in r && r.credentialRequirement);
    const u = await prisma.user.findFirstOrThrow({ where: { tenantId: w.tenantId, email: `newdoc${suffix}@x.test` } });
    assert.equal((await prisma.clinicianVerification.findUnique({ where: { userId: u.id } }))?.status, VerificationStatus.UNVERIFIED);
  });

  it("Kiorex's server-side gates are stored and shown (MOCK by default); a failing platform keeps onboarding working and records only an error code", async () => {
    const s = (await on.summary(w.tenantId))!;
    assert.equal(s.platformMirror, "MOCK");
    assert.match(s.platform.applicationId ?? "", /^pap_/);
    assert.deepEqual(s.platform.gates.map((g) => g.gate).sort(), ["MARKETPLACE_PARTICIPATION", "PAYMENT_ACCEPTANCE", "PAYOUT_ELIGIBILITY", "REGULATED_CLINICAL", "SOFTWARE_SUBSCRIPTION"]);
    assert.ok(s.platform.gates.every((g) => g.open === false), "fixture verification opens nothing");
    assert.equal(s.platform.error, null);
    const failing = new ClinicOnboardingWorkflowService(p, new AuditService(p), onFlags, { mode: "LIVE", sync: async () => { throw Object.assign(new Error("down"), { code: "HTTP_503" }); } } as never);
    await prisma.providerOnboardingRecord.update({ where: { tenantId: w.tenantId }, data: { platformSyncedAt: new Date(0) } });
    const f = (await failing.summary(w.tenantId))!;
    assert.equal(f.platform.error, "HTTP_503");
    assert.equal(f.platform.gates.length, 5, "the last known gates stay");
    await failing.onPrincipalCredential(w.tenantId, w.admin.row.id, "SUBMITTED", { actorId: w.admin.row.id, eventRef: "prver:9:submit" });
    assert.equal(await prisma.auditLog.count({ where: { tenantId: w.tenantId, action: "onboarding.workflow_failed" } }), 0, "a platform outage never fails the Clinic's own record");
  });
});
