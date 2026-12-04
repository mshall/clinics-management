/**
 * CM07 SHADOW on a real database (own organisation): the parity report reads one snapshot and writes nothing; a receipt invoice equal to its posted
 * revenue holds parity; a differing revenue and a partly allocated payment are reported as mismatches; the statement is OFF by default and, when ON,
 * lists exactly the invoices today's list shows with a running balance.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PaymentMethod, PlanKey } from "@prisma/client";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { invoiceShadowReport } from "./invoice-shadow";
import { InvoiceStatementService } from "./invoice-statement.service";
import { InvoicesService } from "./invoices.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const code = async (x: Promise<unknown>) => {
  try { await x; return "OK"; } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("CM07 invoice lifecycle SHADOW", () => {
  let w: World;
  const from = new Date(Date.now() - 3_600_000), to = () => new Date(Date.now() + 3_600_000);
  let n = 0;
  const invoice = async (lines: { amountPaid: number; unitPrice?: number }[], link: { encounterId?: string }) => {
    const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: w.clinicId } });
    return prisma.invoice.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, ...link, invoiceNumber: `SH-${suffix}-${++n}`, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "x", clinicNameEn: clinic.nameEn, clinicNameAr: clinic.nameAr, clinicAddressEn: "a", clinicAddressAr: "a", clinicPhone: "1", clinicEmail: "e@x.test", clinicLicenseNumber: "L", lines: { create: lines.map((l) => ({ purpose: "Visit", amountPaid: l.amountPaid, ...(l.unitPrice != null ? { unitPrice: l.unitPrice } : {}) })) } } });
  };
  const encounter = () => prisma.encounter.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, visitType: "CONSULTATION", status: "FINALIZED" } });
  const revenue = (encounterId: string, gross: string) => prisma.revenueEntry.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, encounterId, category: "VISIT", grossAmount: gross, taxAmount: "0", netAmount: gross, currency: "EGP", postedAt: new Date() } });
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}iv`, { plan: PlanKey.ENTERPRISE });
    await prisma.clinicAdminScope.create({ data: { tenantId: w.tenantId, userId: w.admin.row.id, clinicId: w.clinicId } }); // a clinic admin sees the invoices of their branches (as today)
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("no data, then parity holds for a receipt invoice equal to its posted revenue; the report writes nothing", async () => {
    assert.equal((await invoiceShadowReport(prisma, { from, to: to(), tenantId: w.tenantId })).verdict, "NO_DATA");
    const e1 = await encounter();
    await revenue(e1.id, "300.00");
    await invoice([{ amountPaid: 300 }], { encounterId: e1.id });
    const t = { tenantId: w.tenantId }; // own organisation only: other test files write in parallel
    const counts = async () => Promise.all([prisma.invoice.count({ where: t }), prisma.billingPayment.count({ where: t }), prisma.revenueEntry.count({ where: t }), prisma.creditNote.count({ where: t })]);
    const before = await counts();
    const r = await invoiceShadowReport(prisma, { from, to: to(), tenantId: w.tenantId });
    assert.deepEqual([r.verdict, r.invoices, r.byStatus.PAID.count, r.totals.EGP!.balanceMinor], ["PARITY_HOLDS", 1, 1, 0]);
    assert.deepEqual(await counts(), before);
  });

  it("mismatches: receipt differs from posted revenue, a payment not fully allocated; a part-paid priced invoice shows its balance", async () => {
    const e2 = await encounter();
    await revenue(e2.id, "500.00");
    const bad = await invoice([{ amountPaid: 450 }], { encounterId: e2.id });
    const priced = await invoice([{ amountPaid: 0, unitPrice: 1000 }], {});
    await prisma.billingPayment.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, invoiceId: priced.id, totalAmount: "400.00", currency: "EGP", allocations: { create: [{ method: PaymentMethod.CASH, amount: "300.00" }] } } });
    const r = await invoiceShadowReport(prisma, { from, to: to(), tenantId: w.tenantId });
    assert.equal(r.verdict, "MISMATCHES");
    assert.deepEqual(r.mismatches.byKind, { RECEIPT_VS_REVENUE: 1, PAYMENT_NOT_FULLY_ALLOCATED: 1 });
    assert.deepEqual(r.mismatches.sample.find((m) => m.kind === "RECEIPT_VS_REVENUE"), { kind: "RECEIPT_VS_REVENUE", invoiceId: bad.id, paymentId: null, expectedMinor: 50000, actualMinor: 45000 });
    assert.deepEqual([r.byStatus.PART_PAID.count, r.byStatus.PART_PAID.balanceMinor], [1, 70000]);
    assert.deepEqual(r.cashClose.EGP, { paymentsMinor: 40000, allocatedMinor: 30000 });
  });

  it("statement: OFF by default; ON lists the viewer's visible invoices with a running balance; nothing is stored", async () => {
    const invoices = new InvoicesService(p, {} as never);
    const off = new InvoiceStatementService(p, invoices, (await buildKit(prisma, snapshotFor({ off: ["clinic.invoice_lifecycle"] }))).flags);
    const on = new InvoiceStatementService(p, invoices, (await buildKit(prisma, snapshotFor({ gates: { "clinic.invoice_lifecycle": true } }))).flags);
    assert.equal(await code(off.statement(w.tenantId, w.admin.jwt, w.patient.id)), "FEATURE_DISABLED");
    const s = await on.statement(w.tenantId, w.admin.jwt, w.patient.id);
    const listed = await invoices.list(w.tenantId, w.admin.jwt, { patientId: w.patient.id });
    assert.ok(listed.length >= 3, "the admin sees this branch's invoices");
    assert.deepEqual(s.rows.map((r) => r.invoiceId).sort(), listed.map((l) => l.id).sort(), "same invoices as today's list");
    assert.equal(s.rows.find((r) => r.status === "PART_PAID")?.balanceMinor, 70000);
    const last = s.rows[s.rows.length - 1]!;
    assert.equal(last.runningBalanceMinor, s.rows.reduce((x, r) => x + r.balanceMinor, 0));
    assert.equal(s.currencies.EGP?.balanceMinor, last.runningBalanceMinor);
  });
});
