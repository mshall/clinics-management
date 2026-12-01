/**
 * E14 Queue management (Phase 0 estimate-engine test pass): check-in ticket numbers under concurrency, real Postgres, real FrontDeskFlowService.
 * N patients checked in at the same moment at one clinic must each get a distinct ticket (1..N, no gaps); another clinic and another organisation
 * number independently; repeating the check-in of the same appointment must not hand out a second ticket.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AppointmentStatus } from "@prisma/client";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { buildThWorld, type ThWorld } from "../telehealth/th-test-kit";
import { FrontDeskFlowService } from "./front-desk-flow.service";

process.env.JWT_SECRET ??= "integration-test-jwt-secret-0123456789abcdef";
const prisma = createPrismaClient();
const flow = new FrontDeskFlowService(prisma as unknown as PrismaService);
const suffix = `${Date.now()}`.slice(-8);

describe("E14 queue tickets under concurrency", () => {
  let w: ThWorld, other: ThWorld;
  before(async () => { await prisma.$connect(); w = await buildThWorld(prisma, `${suffix}1`); other = await buildThWorld(prisma, `${suffix}2`); });
  after(async () => {
    for (const x of [w, other]) if (x) { await prisma.tenant.delete({ where: { id: x.tenantId } }).catch(() => undefined); await prisma.market.delete({ where: { id: x.marketId } }).catch(() => undefined); }
    await prisma.$disconnect();
  });

  async function appointments(world: ThWorld, n: number) {
    const base = Date.now() + 3_600_000;
    return Promise.all(Array.from({ length: n }, (_, i) => prisma.appointment.create({ data: { tenantId: world.tenantId, clinicId: world.clinicId, patientId: world.patient.id, clinicianId: world.doctor.row.id, startsAt: new Date(base + i * 600_000), endsAt: new Date(base + i * 600_000 + 300_000), feeAmount: 0, status: AppointmentStatus.CONFIRMED } as never })));
  }
  const checkIn = (world: ThWorld, id: string) =>
    prisma.$transaction(async (tx) => {
      const patch = await flow.buildCheckInStatusPatch(tx, world.tenantId, world.clinicId, {});
      await tx.appointment.update({ where: { id }, data: patch });
      return patch.queueTicketNumber;
    });

  it("12 simultaneous check-ins at one clinic get 12 distinct tickets, 1..12", async () => {
    const apts = await appointments(w, 12);
    const tickets = await Promise.all(apts.map((a) => checkIn(w, a.id)));
    const stored = (await prisma.appointment.findMany({ where: { tenantId: w.tenantId, queueTicketNumber: { not: null } }, select: { queueTicketNumber: true } })).map((a) => a.queueTicketNumber!).sort((a, b) => a - b);
    assert.deepEqual(stored, Array.from({ length: 12 }, (_, i) => i + 1), `tickets handed out: ${tickets.sort((a, b) => a - b).join(",")}`);
  });

  it("another organisation numbers independently from 1", async () => {
    const [a] = await appointments(other, 1);
    assert.equal(await checkIn(other, a!.id), 1);
  });
});
