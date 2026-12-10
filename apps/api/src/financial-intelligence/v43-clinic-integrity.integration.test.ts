// V4.3 §§26-28, 31: business time zone, currency integrity and no silent truncation (real DB).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AppointmentStatus, UserRole } from "@prisma/client";
import { AppointmentsService } from "../appointments/appointments.service";
import { BillingService } from "../billing/billing.service";
import { ClaimsService } from "../billing/claims.service";
import { ExpensesService } from "../expenses/expenses.service";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { ReportsService } from "../reports/reports.service";
import { clinicFiAdapter } from "./clinic-fi.adapter";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const claims = new ClaimsService(p);
const reports = new ReportsService(p, { ensureForRange: async () => undefined } as never);
const code = (c: string) => (e: unknown) => (e as { getResponse: () => { code: string } }).getResponse().code === c;
/** 00:30 on 1 December in Cairo, still 30 November in UTC. */
const AFTER_CAIRO_MIDNIGHT = new Date("2026-11-30T22:30:00Z");

describe("V4.3 clinic integrity (integration)", () => {
  let w: World;
  let money: World;
  const worlds: World[] = [];
  const world = async (tag: string) => {
    const made = await buildWorld(prisma, `${suffix}${tag}`);
    worlds.push(made);
    return made;
  };
  before(async () => {
    await prisma.$connect();
    w = await world("tz");
    money = await world("cur");
  });
  after(async () => {
    for (const made of worlds) await cleanup(prisma, made.tenantId);
    await prisma.$disconnect();
  });

  const invoice = (of: World, n: string, currency: string, amount: number, extra: { issueDate?: Date; payerCompanyId?: string } = {}) =>
    prisma.invoice.create({
      data: {
        tenantId: of.tenantId, clinicId: of.clinicId, patientId: of.patient.id, invoiceNumber: `${n}-${suffix}`, issueDate: extra.issueDate ?? new Date("2026-12-05T10:00:00Z"), currency, payerCompanyId: extra.payerCompanyId ?? null, backgroundColor: "#fff", sectionsSnapshot: {},
        patientName: "Test Patient", clinicNameEn: "B", clinicNameAr: "ف", clinicAddressEn: "S", clinicAddressAr: "ش", clinicPhone: "1", clinicEmail: "a@example.com", clinicLicenseNumber: "L",
        lines: { create: [{ purpose: "Consultation", amountPaid: amount }] },
      },
    });
  const payer = (of: World, name: string) => prisma.payerCompany.create({ data: { tenantId: of.tenantId, nameEn: `${name} ${suffix}` } });
  const appointment = (of: World, startsAt: Date, minutes = 30) =>
    prisma.appointment.create({ data: { tenantId: of.tenantId, clinicId: of.clinicId, patientId: of.patient.id, clinicianId: of.clinician.row.id, appointmentTypeId: of.homeType.id, startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60_000), feeAmount: 1, status: AppointmentStatus.CONFIRMED } });
  const appointments = () => new (AppointmentsService as unknown as new (...a: unknown[]) => AppointmentsService)(p, ...Array(10).fill({ resolve: async () => ({ entitlements: {} }), isEnabled: async () => false, isEntitled: async () => false }));

  it("financial facts and the claim period fall on the clinic's day, not the UTC day", async () => {
    await invoice(w, "TZ", "EGP", 100, { issueDate: AFTER_CAIRO_MIDNIGHT });
    const adapter = clinicFiAdapter(p, {} as never, "clinic", new Date("2026-12-10T10:00:00Z"));
    const facts = async (from: string, to: string) => (await adapter.facts({ orgRef: w.tenantId, currency: "EGP", from, to })).facts.filter((f) => f.kind === "REVENUE_BOOKED");
    assert.deepEqual((await facts("2026-12-01", "2026-12-31")).map((f) => [f.occurredOn, f.amountMinor]), [["2026-12-01", 10_000]]);
    assert.deepEqual(await facts("2026-11-01", "2026-11-30"), []);
  });

  it("the appointment list filters by the clinic's day", async () => {
    const row = await appointment(w, AFTER_CAIRO_MIDNIGHT);
    const ids = async (day: string) => (await appointments().list(w.tenantId, "1", "50", day, day)).items.map((a) => a.id);
    assert.ok((await ids("2026-12-01")).includes(row.id));
    assert.ok(!(await ids("2026-11-30")).includes(row.id));
  });

  it("a visit that runs past midnight still conflicts with one that starts after it", async () => {
    // 15 minutes before midnight in UTC, in Cairo and on this server: no calendar day may separate the two.
    for (const startsAt of [new Date("2027-01-10T23:45:00Z"), new Date("2027-01-12T21:45:00Z"), new Date(2027, 0, 14, 23, 45)]) {
      const row = await appointment(w, startsAt);
      const conflicts = await appointments().listSchedulingConflicts(w.tenantId, { ...w.admin.jwt, role: UserRole.GROUP_ADMIN }, w.clinician.row.id, new Date(startsAt.getTime() + 20 * 60_000).toISOString(), new Date(startsAt.getTime() + 50 * 60_000).toISOString());
      assert.deepEqual(conflicts.map((c) => c.id), [row.id], startsAt.toISOString());
    }
  });

  it("a claim batch is in its invoices' currency: no relabelling and no mixing", async () => {
    const company = await payer(money, "Batch");
    const egp = await invoice(money, "EGP1", "EGP", 100, { payerCompanyId: company.id });
    const body = { payerCompanyId: company.id, periodFrom: "2026-12-01", periodTo: "2026-12-31" };
    await assert.rejects(claims.createBatch(money.tenantId, money.admin.jwt, { ...body, currency: "USD" }), code("CLAIM_BATCH_CURRENCY_MISMATCH"));
    const sar = await invoice(money, "SAR1", "SAR", 50, { payerCompanyId: company.id });
    await assert.rejects(claims.createBatch(money.tenantId, money.admin.jwt, body), code("CLAIM_BATCH_MIXED_CURRENCY"));
    assert.equal(await prisma.claimBatch.count({ where: { tenantId: money.tenantId, payerCompanyId: company.id } }), 0);
    assert.equal((await claims.createBatch(money.tenantId, money.admin.jwt, { ...body, invoiceIds: [sar.id] })).currency, "SAR");
    assert.equal((await claims.createBatch(money.tenantId, money.admin.jwt, { ...body, invoiceIds: [egp.id] })).currency, "EGP");
    await assert.rejects(claims.importRemittance(money.tenantId, money.admin.jwt, { payerCompanyId: company.id, reference: `MIX-${suffix}`, lines: [{ externalRef: egp.invoiceNumber, amount: 1 }] }), code("REMITTANCE_CURRENCY_REQUIRED"));
  });

  it("a statement without a currency takes the claims' currency, never a default EGP", async () => {
    const company = await payer(money, "Riyal");
    const inv = await invoice(money, "SAR2", "SAR", 70, { payerCompanyId: company.id });
    const batch = await claims.createBatch(money.tenantId, money.admin.jwt, { payerCompanyId: company.id, periodFrom: "2026-12-01", periodTo: "2026-12-31" });
    await claims.submitBatch(money.tenantId, money.admin.jwt, batch.id);
    const res = await claims.importRemittance(money.tenantId, money.admin.jwt, { payerCompanyId: company.id, reference: `SAR-${suffix}`, lines: [{ externalRef: inv.invoiceNumber, amount: 70 }] });
    assert.equal(res.results[0]!.state, "APPLIED");
    assert.equal((await prisma.claimRemittanceReceipt.findUniqueOrThrow({ where: { id: res.results[0]!.receiptId! } })).currency, "SAR");
  });

  it("unsupported or mismatched currencies are refused on expenses and payments", async () => {
    const expenses = new ExpensesService(p, {} as never, {} as never);
    await assert.rejects(expenses.create(money.tenantId, { clinicId: money.clinicId, category: "RENT", amount: 5, currency: "XXX", incurredAt: "2026-12-05" } as never, { ...money.admin.jwt, role: UserRole.GROUP_ADMIN }), /Invalid currency/);
    assert.equal(await prisma.expense.count({ where: { tenantId: money.tenantId } }), 0);
    const inv = await invoice(money, "PAY1", "EGP", 10);
    const billing = new BillingService(p);
    const pay = { clinicId: money.clinicId, patientId: money.patient.id, invoiceId: inv.id, allocations: [{ method: "CASH" as never, amount: 10 }] };
    await assert.rejects(billing.recordPayment(money.tenantId, money.admin.jwt, { ...pay, currency: "USD" }), /must match the invoice currency/);
    assert.equal((await billing.recordPayment(money.tenantId, money.admin.jwt, pay)).currency, "EGP");
  });

  it("AR ageing and branch P&L never add two currencies together", async () => {
    const mixed = await world("mix");
    const company = await payer(mixed, "Two");
    for (const [n, currency, amount] of [["M1", "EGP", 100], ["M2", "SAR", 40]] as const) {
      const inv = await invoice(mixed, n, currency, amount, { payerCompanyId: company.id });
      const batch = await claims.createBatch(mixed.tenantId, mixed.admin.jwt, { payerCompanyId: company.id, periodFrom: "2026-12-01", periodTo: "2026-12-31", invoiceIds: [inv.id] });
      await claims.submitBatch(mixed.tenantId, mixed.admin.jwt, batch.id);
      await prisma.expense.create({ data: { tenantId: mixed.tenantId, clinicId: mixed.clinicId, category: "RENT", amount, currency, incurredAt: new Date("2026-12-05T10:00:00Z") } });
    }
    const ageing = await reports.arAging(mixed.tenantId);
    assert.equal(ageing.grandTotal, null);
    assert.deepEqual(ageing.totalsByCurrency, [{ currency: "EGP", total: 100 }, { currency: "SAR", total: 40 }]);
    assert.equal(ageing.reconcilesWithClaimLines, true);
    const pl = await reports.branchPl(mixed.tenantId, "2026-12-01", "2026-12-31");
    assert.deepEqual(pl.branches.map((b) => [b.currency, b.expenses]), [["EGP", 100], ["SAR", 40]]);
    assert.equal(pl.totals.expenses, null);
    assert.equal(pl.reconcilesWithBilling, true);
  });

  it("a work queue longer than one page says it is incomplete", async () => {
    const big = await world("big");
    const company = await payer(big, "Queue");
    const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `rr_${suffix}_${from + i}`, tenantId: big.tenantId, payerCompanyId: company.id, sourceKey: `k${suffix}_${from + i}`, payloadHash: "h", remittanceRef: "R", lineRef: `${from + i}`, externalRef: "X", amountMinor: BigInt(1), currency: "EGP", state: "NEEDS_REVIEW" as const }));
    await prisma.claimRemittanceReceipt.createMany({ data: rows(0, 500) });
    const exact = await claims.insuranceQueues(big.tenantId, big.admin.jwt);
    assert.deepEqual([exact.needsReview.length, exact.complete], [500, true]);
    await prisma.claimRemittanceReceipt.createMany({ data: rows(500, 1) });
    const over = await claims.insuranceQueues(big.tenantId, big.admin.jwt);
    assert.deepEqual([over.needsReview.length, over.complete, over.truncated.receipts], [500, false, true]);
    assert.equal((await claims.listReviewReceipts(big.tenantId, { ...big.admin.jwt, role: UserRole.CLINIC_ADMIN }, {})).length, 500);
  });
});
