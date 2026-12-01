/**
 * E25 / E29 / E30 cross-cutting check (Phase 0 estimate-engine test pass): clinical state and payment state are separate machines.
 * A FINALIZED, signed encounter with prescription and clinical text is paid, mis-paid, double-submitted and refunded. In every case the
 * clinical record (status, signature/finalise times, SOAP text, medications) is byte-identical afterwards; only money tables move.
 * Real Postgres, real services, fresh organisation (seeded organisations are never written).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { RevenueStatus, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { postRevenue } from "../compliance/post-revenue";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { PatientMoneyService } from "./patient-money.service";
import { SplitPaymentService } from "./split-payment.service";

const prisma = createPrismaClient();
const svc = prisma as unknown as PrismaService;
const split = new SplitPaymentService(svc);
const money = new PatientMoneyService(svc);
const stamp = Date.now();
const code = (c: string) => (e: { response?: { code?: string } }) => e.response?.code === c;

describe("E25/E29/E30: a payment outcome never changes the clinical record", () => {
  let tenantId = "", clinicId = "", patientId = "", doctorId = "", encounterId = "";
  let desk: JwtUser, finance: JwtUser;

  const clinicalSnapshot = async () => {
    const e = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, include: { medications: true } });
    return JSON.stringify({
      status: e.status, signedAt: e.signedAt, finalizedAt: e.finalizedAt, clinicianId: e.clinicianId, subjective: e.subjective, objective: e.objective,
      assessment: e.assessment, plan: e.plan, noMedications: e.noMedications, meds: e.medications.map((m) => [m.id, m.drugName, m.dosage, m.frequency, m.duration]).sort(),
    });
  };
  const moneyCounts = async () => ({
    payments: await prisma.billingPayment.count({ where: { tenantId } }),
    revenue: await prisma.revenueEntry.count({ where: { tenantId } }),
    refunds: await prisma.billingRefund.count({ where: { tenantId } }),
  });

  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    tenantId = (await prisma.tenant.create({ data: { name: `E25 ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
    clinicId = (await prisma.clinic.create({ data: { tenantId, nameEn: `E25 Branch ${stamp}`, nameAr: "فرع", country: base.country, city: base.city, addressEn: "Street", addressAr: "شارع", locationUrl: "https://maps.example/e25", timezone: base.timezone, phone: base.phone, email: `e25.${stamp}@example.com`, licenseNumber: `E25-${stamp}`, defaultCurrency: base.defaultCurrency } })).id;
    const mk = async (role: UserRole, t: string) => {
      const u = await prisma.user.create({ data: { tenantId, email: `e25.${t}.${stamp}@example.com`, passwordHash: "x", displayName: t, role } });
      return { u, jwt: { userId: u.id, tenantId, email: u.email, role, additionalRoles: [] } as unknown as JwtUser };
    };
    desk = (await mk(UserRole.RECEPTIONIST, "desk")).jwt;
    finance = (await mk(UserRole.FINANCE_OFFICER, "fin")).jwt;
    doctorId = (await mk(UserRole.PHYSICIAN, "dr")).u.id;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `E25-${stamp}`, firstNameEn: "Clinical", lastNameEn: "Safe", gender: "UNKNOWN", phone: "+201055525001" } })).id;
    const signedAt = new Date();
    encounterId = (await prisma.encounter.create({
      data: { tenantId, clinicId, patientId, clinicianId: doctorId, visitType: "CONSULTATION", status: "FINALIZED", signedAt, finalizedAt: signedAt, subjective: "cough 3 days", objective: "chest clear", assessment: "URTI", plan: "rest and fluids",
        medications: { create: [{ tenantId, drugName: "Paracetamol 500", dosage: "1 tab", frequency: "tid", duration: "3 days" }] } } as never,
    })).id;
    await prisma.$transaction((tx) => postRevenue(tx, { tenantId, clinicId, patientId, encounterId, category: "VISIT_FEE", description: "Visit fee balance due", grossAmount: 500, taxAmount: 0, netAmount: 500, currency: "EGP", status: RevenueStatus.RECEIVABLE }));
  });

  after(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId } }).catch(() => undefined);
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  const pay = (amount: number, key?: string) => split.record(tenantId, desk, { clinicId, patientId, target: { kind: "VISIT", encounterId }, allocations: [{ method: "CASH", amount }] as never }, key);

  it("an over-payment is refused, posts nothing, and the clinical record is untouched", async () => {
    const c0 = await clinicalSnapshot(), m0 = await moneyCounts();
    await assert.rejects(() => pay(900), code("VISIT_BALANCE_EXCEEDED"));
    assert.deepEqual(await moneyCounts(), m0);
    assert.equal(await clinicalSnapshot(), c0);
  });

  it("a payment for another patient's encounter is refused without side effects", async () => {
    const other = (await prisma.patient.create({ data: { tenantId, mrn: `E25-O-${stamp}`, firstNameEn: "Other", lastNameEn: "Patient", gender: "UNKNOWN", phone: "+201055525002" } })).id;
    const c0 = await clinicalSnapshot(), m0 = await moneyCounts();
    await assert.rejects(() => split.record(tenantId, desk, { clinicId, patientId: other, target: { kind: "VISIT", encounterId }, allocations: [{ method: "CASH", amount: 10 }] as never }), /not found/i);
    assert.deepEqual(await moneyCounts(), m0);
    assert.equal(await clinicalSnapshot(), c0);
  });

  it("a successful partial payment moves money only; replaying it with the same key posts nothing more", async () => {
    const c0 = await clinicalSnapshot();
    const first = await pay(200, `e25-${stamp}`);
    const m1 = await moneyCounts();
    const again = await pay(200, `e25-${stamp}`);
    assert.equal((again as { idempotentReplay?: boolean }).idempotentReplay, true);
    assert.deepEqual(await moneyCounts(), m1, "replay posted again");
    assert.equal(await clinicalSnapshot(), c0);
    assert.ok(first);
  });

  it("parallel duplicate submissions with one key post exactly once", async () => {
    const m0 = await moneyCounts();
    const key = `e25-par-${stamp}`;
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => pay(50, key)));
    assert.equal(r.filter((x) => x.status === "rejected").length, 0);
    const m1 = await moneyCounts();
    assert.equal(m1.payments - m0.payments, 1);
  });

  it("a refund (and a refund that exceeds the payment) leaves the clinical record untouched", async () => {
    const c0 = await clinicalSnapshot();
    const p = await prisma.billingPayment.findFirstOrThrow({ where: { tenantId }, orderBy: { createdAt: "asc" } });
    const m0 = await moneyCounts();
    await assert.rejects(() => money.createRefund(tenantId, finance, { clinicId, patientId, paymentId: p.id, amount: Number(p.totalAmount) + 1, reason: "too much" } as never), code("REFUND_EXCEEDS_BALANCE"));
    assert.equal((await moneyCounts()).refunds, m0.refunds, "over-refund stored a row");
    await money.createRefund(tenantId, finance, { clinicId, patientId, paymentId: p.id, amount: 10, reason: "goodwill" } as never);
    assert.equal(await clinicalSnapshot(), c0);
  });
});
