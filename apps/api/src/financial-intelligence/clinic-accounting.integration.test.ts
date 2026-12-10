import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { EncounterStatus, PaymentMethod } from "@prisma/client";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { ClinicAccountingService } from "./clinic-accounting.service";

const prisma = createPrismaClient();
const svc = new ClinicAccountingService(prisma as unknown as PrismaService);
const suffix = `${Date.now()}`.slice(-9);
const status = (e: unknown) => (e as { getStatus: () => number }).getStatus();
const q = { from: "2027-03-01", to: "2027-03-31" };

describe("ADR-113 Clinic accounting journal (integration)", () => {
  let w: World;
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}ac`);
  });
  after(async () => {
    delete process.env.CLINIC_ACCOUNTING_MAP_ENABLED;
    delete process.env.CLINIC_ACCOUNTING_CUTOVER;
    await prisma.billingPayment.deleteMany({ where: { tenantId: w.tenantId } });
    await prisma.invoice.deleteMany({ where: { tenantId: w.tenantId } });
    await prisma.encounter.deleteMany({ where: { tenantId: w.tenantId } });
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("can be switched off, is owner or group admin only, and maps the records of the period", async () => {
    process.env.CLINIC_ACCOUNTING_MAP_ENABLED = "false";
    await assert.rejects(svc.journal(w.tenantId, w.admin.jwt, q), (e) => status(e) === 404);
    delete process.env.CLINIC_ACCOUNTING_MAP_ENABLED; // unset = on
    await assert.rejects(svc.journal(w.tenantId, w.clinician.jwt, q), (e) => status(e) === 403);

    const at = new Date("2027-03-10T10:00:00Z");
    const enc = await prisma.encounter.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, visitType: "consultation", status: EncounterStatus.FINALIZED, finalizedAt: at } });
    const inv = await prisma.invoice.create({
      data: {
        tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, encounterId: enc.id, invoiceNumber: `AC-${suffix}`, issueDate: at, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {},
        patientName: "Test Patient", clinicNameEn: "B", clinicNameAr: "ف", clinicAddressEn: "S", clinicAddressAr: "ش", clinicPhone: "1", clinicEmail: "a@example.com", clinicLicenseNumber: "L",
        lines: { create: [{ purpose: "Consultation", amountPaid: 250.5 }] },
      },
    });
    await prisma.billingPayment.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, invoiceId: inv.id, totalAmount: 100, currency: "EGP", createdAt: new Date("2027-03-11T10:00:00Z"), allocations: { create: [{ method: PaymentMethod.CASH, amount: 100 }] } } });

    const r = await svc.journal(w.tenantId, w.admin.jwt, q);
    assert.equal(r.status, "PREVIEW_NO_CUT_OVER");
    assert.deepEqual(r.claimReconciliation, { totalsByCurrency: {}, differences: [] });
    assert.deepEqual(r.movementByAccountMinor.EGP, { PATIENT_RECEIVABLE: 15_050, SERVICE_REVENUE: -25_050, CASH: 10_000 });
    await prisma.revenueEntry.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, category: "VISIT", grossAmount: 40, taxAmount: 0, netAmount: 40, currency: "EGP", postedAt: at } });
    const again = await svc.journal(w.tenantId, w.admin.jwt, q);
    assert.deepEqual(again.exceptions.map((e) => [e.code, e.amountMinor]), [["COLLECTION_NOT_LINKED_TO_AN_INVOICE", 4_000]]);
    assert.equal(again.entries.length, r.entries.length);
    process.env.CLINIC_ACCOUNTING_CUTOVER = "2027-03-11";
    const cut = await svc.journal(w.tenantId, w.admin.jwt, q);
    assert.deepEqual(cut.entries.map((e) => e.event), ["COLLECTION"]);
    assert.equal(cut.from, "2027-03-11");
  });
});
