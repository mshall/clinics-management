/**
 * CM09 on a real database (own organisation): flag OFF refuses; owner only; without a counsel-approved period every record is retained and nothing is
 * ever deleted; an approved period makes old records "would be eligible" (still never deleted) unless a legal hold (or the organisation's offboarding
 * hold) covers them; the erasure plan keeps what a hold or period protects; holds are placed with a reason and released into history.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { RetentionService } from "./retention.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const code = async (x: Promise<unknown>) => {
  try { await x; return "OK"; } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("CM09 retention and legal hold (disposal disabled)", () => {
  let w: World, on: RetentionService, off: RetentionService, marketId = "";
  const owner = () => w.admin.jwt as JwtUser;
  before(async () => {
    await prisma.$connect();
    const eg = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    // a private market copy, so the approved retention rule never touches the shared EG row other tests read
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = eg as unknown as Record<string, unknown>;
    marketId = (await prisma.market.create({ data: { ...(rest as object), code: `R${suffix.slice(-5)}`, clinicalConfig: {} } as never })).id;
    w = await buildWorld(prisma, `${suffix}rt`, { marketId });
    await prisma.encounter.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, visitType: "CONSULTATION", status: "FINALIZED", createdAt: new Date("2010-01-01"), finalizedAt: new Date("2010-01-01") } });
    on = new RetentionService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ gates: { "clinic.data_retention_v2": true } }))).flags);
    off = new RetentionService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ off: ["clinic.data_retention_v2"] }))).flags);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.market.delete({ where: { id: marketId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("flag OFF refuses; only the owner (or a group admin) sees it", async () => {
    assert.equal(await code(off.overview(w.tenantId, owner())), "FEATURE_DISABLED");
    assert.equal(await code(on.overview(w.tenantId, w.clinician.jwt as JwtUser)), "OWNER_REQUIRED");
    assert.equal(await code(on.overview(w.tenantId, { ...w.clinician.jwt, role: UserRole.GROUP_ADMIN } as JwtUser)), "OK");
  });

  it("no counsel-approved period: everything is retained; an unapproved rule is ignored; nothing is deleted", async () => {
    await prisma.market.update({ where: { id: marketId }, data: { clinicalConfig: { retentionRules: [{ market: (await prisma.market.findUniqueOrThrow({ where: { id: marketId } })).code, recordType: "ENCOUNTER", months: 12, from: "CLOSED", basis: "draft" }] } } });
    const before = await prisma.encounter.count({ where: { tenantId: w.tenantId } });
    const r = await on.overview(w.tenantId, owner());
    assert.equal(r.disposalEnabled, false);
    assert.deepEqual(r.approvedRules, []);
    assert.deepEqual(r.recordTypes.ENCOUNTER, { NO_APPROVED_PERIOD: 1 });
    assert.equal(await prisma.encounter.count({ where: { tenantId: w.tenantId } }), before);
  });

  it("an approved period marks old records as would-be eligible; a legal hold and the offboarding hold win; holds keep history", async () => {
    const m = await prisma.market.findUniqueOrThrow({ where: { id: marketId } });
    await prisma.market.update({ where: { id: marketId }, data: { clinicalConfig: { retentionRules: [{ market: m.code, recordType: "ENCOUNTER", months: 120, from: "CLOSED", basis: "counsel memo", approvedBy: "counsel" }] } } });
    assert.deepEqual((await on.overview(w.tenantId, owner())).recordTypes.ENCOUNTER, { WOULD_BE_ELIGIBLE: 1 });
    assert.equal(await code(on.placeHold(w.tenantId, owner(), { reason: "x" })), "HOLD_REASON_REQUIRED");
    const hold = await on.placeHold(w.tenantId, owner(), { patientId: w.patient.id, reason: "Pending malpractice claim" });
    assert.deepEqual((await on.overview(w.tenantId, owner())).recordTypes.ENCOUNTER, { LEGAL_HOLD: 1 });
    await on.releaseHold(w.tenantId, owner(), hold.id);
    assert.deepEqual((await on.overview(w.tenantId, owner())).recordTypes.ENCOUNTER, { WOULD_BE_ELIGIBLE: 1 });
    assert.equal((await on.listHolds(w.tenantId, owner())).items.length, 1, "released holds stay as history");
    await prisma.tenantOffboarding.create({ data: { tenantId: w.tenantId, legalHold: true } });
    assert.deepEqual((await on.overview(w.tenantId, owner())).recordTypes.ENCOUNTER, { LEGAL_HOLD: 1 }, "the organisation's offboarding hold wins too");
    await prisma.tenantOffboarding.delete({ where: { tenantId: w.tenantId } });
  });

  it("erasure plan: only for erasure requests; counts what could go and what must stay; read only", async () => {
    const mk = (kind: string) => prisma.patientDataRequest.create({ data: { id: `dsr_${kind}_${suffix}`, tenantId: w.tenantId, patientId: w.patient.id, kind, state: "RECEIVED", dueOn: "2027-12-31", extended: false, requestJson: { requestId: `dsr_${kind}_${suffix}`, orgRef: w.tenantId, subjectRef: w.patient.id, kind, state: "RECEIVED", receivedAt: new Date().toISOString(), dueOn: "2027-12-31", extended: false, history: [] }, createdById: w.admin.row.id } });
    const access = await mk("ACCESS");
    const erase = await mk("ERASURE");
    assert.equal(await code(on.erasurePlan(w.tenantId, owner(), access.id)), "NOT_AN_ERASURE_REQUEST");
    await on.placeHold(w.tenantId, owner(), { patientId: w.patient.id, recordType: "ENCOUNTER", reason: "Court order 12/2027" });
    const plan = await on.erasurePlan(w.tenantId, owner(), erase.id);
    assert.equal(plan.disposalEnabled, false);
    assert.equal(plan.keepByReason["ENCOUNTER:legal hold"], 1, JSON.stringify(plan.keepByReason));
    assert.equal(plan.keepByReason["PATIENT:retention period not yet set by counsel"], 1, "no approved period: kept");
    assert.equal(plan.eraseCount, 0);
    assert.ok(await prisma.patient.findUnique({ where: { id: w.patient.id } }), "nothing is erased");
  });
});
