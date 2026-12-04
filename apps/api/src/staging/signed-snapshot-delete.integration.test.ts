/**
 * Founder-approved safety fix (A2, A3): a signed lab or radiology snapshot is never deleted, directly or by cascade (patient, order, organisation).
 * The only route that removes them is the staging sales-demo reset, which is refused in production before anything is deleted.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bypassImmutable } from "../common/test-immutable-bypass.fixture";
import { buildWorld, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { purgeSalesDemoTransactionalData } from "./sales-demo-reset";

const prisma = createPrismaClient();
const suffix = `${Date.now()}`.slice(-9);
const env = { NODE_ENV: process.env.NODE_ENV, KIORLY_ENV: process.env.KIORLY_ENV, ALLOW_DEMO_RESET: process.env.ALLOW_DEMO_RESET };
const setEnv = (e: Partial<typeof env>) => { for (const [k, v] of Object.entries(e)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };

describe("signed snapshots are never deleted; only the staging demo reset removes them", () => {
  let w: World;
  const snapshot = async () => {
    const order = await prisma.clinicalOrder.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, kind: "LAB", status: "ORDERED", orderedAt: new Date() } as never });
    return prisma.labOrderSnapshot.create({ data: { tenantId: w.tenantId, orderId: order.id, version: 1, canonicalJson: "{}", digestSha256: "0".repeat(64), issuedAt: new Date(), validUntil: new Date(Date.now() + 86_400_000) } });
  };
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}sn`);
  });
  after(async () => {
    setEnv(env);
    await bypassImmutable(prisma, (tx) => tx.labOrderSnapshot.deleteMany({ where: { tenantId: w.tenantId } })).catch(() => undefined);
    await prisma.tenant.delete({ where: { id: w.tenantId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("a direct delete, a patient delete and an organisation delete are all refused while a signed snapshot exists; both tables carry the trigger", async () => {
    const s = await snapshot();
    await assert.rejects(() => prisma.labOrderSnapshot.delete({ where: { id: s.id } }), /immutable/i);
    await assert.rejects(() => prisma.patient.delete({ where: { id: w.patient.id } }), /immutable/i, "cascade from the patient");
    await assert.rejects(() => prisma.clinicalOrder.delete({ where: { id: s.orderId } }), /immutable/i, "cascade from the order");
    await assert.rejects(() => prisma.tenant.delete({ where: { id: w.tenantId } }), /immutable/i, "cascade from the organisation");
    assert.ok(await prisma.labOrderSnapshot.findUnique({ where: { id: s.id } }));
    const trig = await prisma.$queryRawUnsafe<{ tgname: string }[]>(`SELECT tgname FROM pg_trigger WHERE tgname IN ('LabOrderSnapshot_no_delete', 'RadiologyReferralSnapshot_no_delete')`);
    assert.equal(trig.length, 2);
  });

  it("production: the demo purge refuses before deleting anything", async () => {
    setEnv({ NODE_ENV: "production", KIORLY_ENV: undefined, ALLOW_DEMO_RESET: undefined });
    try {
      await assert.rejects(() => purgeSalesDemoTransactionalData(prisma, w.tenantId), /disabled in production/);
    } finally {
      setEnv(env);
    }
    assert.ok((await prisma.labOrderSnapshot.count({ where: { tenantId: w.tenantId } })) >= 1, "nothing was removed");
    assert.ok(await prisma.patient.findUnique({ where: { id: w.patient.id } }));
  });

  it("staging: the explicit demo purge removes the demo organisation's signed snapshots, then its patients", async () => {
    setEnv({ NODE_ENV: "production", KIORLY_ENV: "staging", ALLOW_DEMO_RESET: undefined });
    try {
      await purgeSalesDemoTransactionalData(prisma, w.tenantId);
    } finally {
      setEnv(env);
    }
    assert.equal(await prisma.labOrderSnapshot.count({ where: { tenantId: w.tenantId } }), 0);
    assert.equal(await prisma.patient.count({ where: { tenantId: w.tenantId } }), 0);
  });
});
