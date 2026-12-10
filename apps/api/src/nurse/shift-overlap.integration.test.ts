import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { assertNoShiftOverlap } from "./shift-overlap.contract";

const prisma = createPrismaClient();
const busy = (e: unknown) => (e as { getResponse?: () => { code?: string } }).getResponse?.()?.code === "CLINICIAN_BUSY";

describe("a private-duty shift blocks visit booking (integration)", () => {
  let w: World;
  const at = (h: number) => new Date(Date.UTC(2027, 2, 1, h));
  before(async () => {
    w = await buildWorld(prisma, `${`${Date.now()}`.slice(-9)}so`);
    await prisma.shiftBooking.create({ data: { tenantId: w.tenantId, patientId: w.patient.id, nurseId: w.clinician.row.id, startsAt: at(8), endsAt: at(20), durationHours: 12 } });
  });
  after(async () => {
    await prisma.shiftBooking.deleteMany({ where: { tenantId: w.tenantId } });
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  const check = (start: Date, end: Date, clinicianId = w.clinician.row.id) => prisma.$transaction((tx) => assertNoShiftOverlap(tx, w.tenantId, clinicianId, start, end));

  it("refuses an overlapping time and allows the edges and other clinicians", async () => {
    await assert.rejects(check(at(10), at(11)), busy);
    await assert.rejects(check(at(19), at(21)), busy);
    await check(at(20), at(21));
    await check(at(7), at(8));
    await check(at(10), at(11), w.admin.row.id);
  });
});
