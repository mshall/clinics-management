import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { emptyAvailabilityWeek } from "./availability-week-schema";

/**
 * FS-01: an appointment type created without the newer scheduling fields keeps the prior behaviour (no buffers, 120 min notice, 30 days ahead, no room,
 * open to every patient), and availability templates carry the versioned week. The test owns its rows (its own organisation), so it does not depend on
 * whatever other tests or seeds left in the database (it used to read any 5 existing rows and failed on a long-lived dev database with home-visit types).
 */
const prisma = createPrismaClient();
const suffix = `${Date.now()}`.slice(-9);

describe("FS-01 existing appointment types after migration", () => {
  let w: World;
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}fs`);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("defaults preserve prior behaviour (15 min, no buffers, 120 min notice)", async () => {
    const t = await prisma.appointmentType.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, nameEn: "Consultation", nameAr: "كشف", durationMinutes: 15, feeAmount: 100 } });
    assert.equal(t.durationMinutes, 15);
    assert.equal(t.bufferBeforeMin, 0);
    assert.equal(t.bufferAfterMin, 0);
    assert.equal(t.minNoticeMinutes, 120);
    assert.equal(t.maxDaysAhead, 30);
    assert.equal(t.requiresRoom, false);
    assert.equal(t.newPatientOnly, false);
  });

  it("availability templates use versioned weekJson when present", async () => {
    const r = await prisma.clinicianAvailabilityTemplate.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, clinicianId: w.clinician.row.id, weekJson: emptyAvailabilityWeek("Africa/Cairo") } });
    const week = r.weekJson as Record<string, unknown>;
    assert.equal(week.version, 1);
    assert.ok(week.days && typeof week.days === "object");
  });
});
