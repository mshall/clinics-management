/**
 * E13 Scheduling (Phase 0 estimate-engine test pass): front-desk booking under concurrency, real Postgres, real AppointmentsService.
 *   - N parallel requests for the same clinician and the same start create exactly one appointment; the rest are refused with a conflict
 *   - allowDoubleBook is an explicit, audited choice and still works
 *   - a different clinician at the same time is independent
 *   - tenant isolation: another organisation cannot book into this organisation's clinic or clinician
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { buildThKit, buildThWorld, type ThKit, type ThWorld } from "../telehealth/th-test-kit";

process.env.JWT_SECRET ??= "integration-test-jwt-secret-0123456789abcdef";
const prisma = createPrismaClient();
const suffix = `${Date.now()}`.slice(-9);

describe("E13 front-desk booking concurrency", () => {
  let w: ThWorld, other: ThWorld, kit: ThKit;
  before(async () => {
    await prisma.$connect();
    w = await buildThWorld(prisma, suffix);
    other = await buildThWorld(prisma, `${suffix}9`.slice(-9));
    kit = buildThKit(prisma);
  });
  after(async () => {
    for (const x of [w, other]) if (x) {
      await prisma.tenant.delete({ where: { id: x.tenantId } }).catch(() => undefined);
      await prisma.market.delete({ where: { id: x.marketId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  const book = (world: ThWorld, startsAt: string, clinicianId = world.doctor.row.id, extra: Record<string, unknown> = {}) =>
    kit.appointments.create(world.tenantId, world.admin.jwt, { clinicId: world.clinicId, patientId: world.patient.id, clinicianId, startsAt, endsAt: new Date(Date.parse(startsAt) + 20 * 60_000).toISOString(), ...extra } as never);
  const countAt = (world: ThWorld, clinicianId: string, startsAt: string) => prisma.appointment.count({ where: { tenantId: world.tenantId, clinicianId, startsAt: new Date(startsAt) } });

  it("10 parallel bookings of one slot create exactly one appointment", async () => {
    const startsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => book(w, startsAt)));
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const stored = await countAt(w, w.doctor.row.id, startsAt);
    assert.equal(stored, 1, `${stored} appointments stored for one slot (${ok} requests succeeded)`);
    assert.equal(ok, 1);
    for (const r of results) if (r.status === "rejected") assert.equal((r.reason as { status?: number }).status, 409, String((r.reason as Error).message).slice(0, 120));
  });

  it("a different clinician at the same time is independent", async () => {
    const startsAt = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const r = await Promise.allSettled([book(w, startsAt, w.doctor.row.id), book(w, startsAt, w.otherDoctor.row.id)]);
    assert.deepEqual(r.map((x) => x.status), ["fulfilled", "fulfilled"]);
  });

  it("allowDoubleBook is explicit: it succeeds where the default is refused", async () => {
    const startsAt = new Date(Date.now() + 5 * 86_400_000).toISOString();
    await book(w, startsAt);
    await assert.rejects(() => book(w, startsAt), (e: { status?: number }) => e.status === 409);
    await book(w, startsAt, w.doctor.row.id, { allowDoubleBook: true });
    assert.equal(await countAt(w, w.doctor.row.id, startsAt), 2);
  });

  it("another organisation cannot book into this clinic or with this clinician", async () => {
    const startsAt = new Date(Date.now() + 6 * 86_400_000).toISOString();
    const before = await prisma.appointment.count({ where: { tenantId: w.tenantId } });
    await assert.rejects(() => kit.appointments.create(other.tenantId, other.admin.jwt, { clinicId: w.clinicId, patientId: other.patient.id, clinicianId: w.doctor.row.id, startsAt, endsAt: new Date(Date.parse(startsAt) + 20 * 60_000).toISOString() } as never));
    assert.equal(await prisma.appointment.count({ where: { tenantId: w.tenantId } }), before);
    assert.equal(await prisma.appointment.count({ where: { tenantId: other.tenantId, clinicianId: w.doctor.row.id } }), 0);
  });
});
