/**
 * E15 Clinical orders (Phase 0 estimate-engine test pass), on the KCV204 fixture: 6 parallel "send to lab" requests for one placed order emit ONE
 * LabOrderPlaced; another organisation cannot hand off this organisation's order.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ClinicalOrderKind, Gender, PrismaClient } from "@prisma/client";
import { ConflictException } from "@nestjs/common";
import { Readable } from "node:stream";
import { RecordShareService } from "../marketplace/record-share.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import type { PrismaService } from "../prisma/prisma.service";
import { ClinicalOrdersService } from "./clinical-orders.service";
import { createPrismaClient } from "../prisma/create-prisma-client";

const prisma = createPrismaClient();

describe("E15 lab order hand-off under parallel requests", () => {
  const suffix = `e15-${Date.now()}`;
  let tenantId: string;
  let clinicId: string;
  let patientId: string;
  let svc: ClinicalOrdersService;

  before(async () => {
    await prisma.$connect();
    const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    tenantId = (await prisma.tenant.create({ data: { name: `KCV204 ${suffix}`, marketId: market.id, deploymentCell: "frankfurt", baseCurrency: "EGP" } })).id;
    clinicId = (
      await prisma.clinic.create({
        data: {
          tenantId,
          nameEn: "KCV204",
          nameAr: "ا",
          addressEn: "x",
          addressAr: "ا",
          country: "EG",
          city: "Cairo",
          locationUrl: "https://maps.example/kcv204",
          timezone: "Africa/Cairo",
          phone: "201000000204",
          email: `kcv204.${suffix}@example.com`,
          licenseNumber: `EG-KCV204-${suffix}`,
          defaultCurrency: "EGP",
        },
      })
    ).id;
    patientId = (
      await prisma.patient.create({
        data: { tenantId, mrn: `KCV204-${suffix}`, firstNameEn: "Lab", lastNameEn: "Patient", gender: Gender.M, phone: `2012${suffix.slice(-8)}`, homeBranchId: clinicId, nationalId: "29001011234999" },
      })
    ).id;
    const p = prisma as unknown as PrismaService;
    svc = new ClinicalOrdersService(p, { queueMessage: async () => ({ id: "x" }), ensureDefaultTemplates: async () => undefined } as never, new RecordShareService(p), new OutboxEventService(p));
  });

  after(async () => {
    if (tenantId) {
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.patientRecordShareConsent.deleteMany({ where: { tenantId } });
      await prisma.clinicalOrderItem.deleteMany({ where: { order: { tenantId } } });
      await prisma.clinicalOrder.deleteMany({ where: { tenantId } });
      await prisma.patient.deleteMany({ where: { tenantId } });
      await prisma.clinic.deleteMany({ where: { tenantId } });
      await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("6 parallel hand-offs of one order emit exactly one LabOrderPlaced", async () => {
    await prisma.patientRecordShareConsent.create({ data: { tenantId, patientId, scope: "LAB_RESULTS", granted: true, source: "test" } });
    const order = await svc.create(tenantId, undefined, { clinicId, patientId, kind: ClinicalOrderKind.LAB, items: [{ code: "CBC", nameEn: "CBC" }] });
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => svc.handoffToLab(tenantId, order.id, undefined)));
    const events = await prisma.outboxEvent.count({ where: { tenantId, type: "LabOrderPlaced", aggregateId: order.id } });
    assert.equal(events, 1, `${events} LabOrderPlaced events; results ${r.map((x) => x.status).join(",")}`);
  });

  it("another organisation cannot hand off this order", async () => {
    const order = await svc.create(tenantId, undefined, { clinicId, patientId, kind: ClinicalOrderKind.LAB, items: [{ code: "GLU", nameEn: "Glucose" }] });
    const other = await prisma.tenant.findFirstOrThrow({ where: { id: { not: tenantId } }, select: { id: true } });
    await assert.rejects(() => svc.handoffToLab(other.id, order.id, undefined), (e: { status?: number }) => e.status === 404);
    assert.equal(await prisma.outboxEvent.count({ where: { aggregateId: order.id } }), 0);
  });
});
