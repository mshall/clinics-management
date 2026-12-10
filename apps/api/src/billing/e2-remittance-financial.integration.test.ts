// V4.2 Wave 1 item 8 — the 23 financial regression cases for claim remittance resolution (real DB).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Prisma, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import type { PrismaService } from "../prisma/prisma.service";
import { ClaimsService } from "./claims.service";
import { createPrismaClient } from "../prisma/create-prisma-client";

const prisma = createPrismaClient();
const stamp = `f${Date.now()}`;

/** Fault injection at the side-effect boundaries inside the remittance transaction. */
const faults = { failOn: new Set<string>() };
function fault(name: string) {
  if (faults.failOn.delete(name)) throw new Error(`INJECTED_CRASH:${name}`);
}
function wrapTx(tx: any): any {
  const wrapModel = (model: string, methods: string[]) =>
    new Proxy(tx[model], {
      get(t, p: string) {
        const f = t[p];
        if (methods.includes(p)) return (...a: unknown[]) => { fault(`${model}.${p}:before`); return f.apply(t, a).then((r: unknown) => { fault(`${model}.${p}:after`); return r; }); };
        return typeof f === "function" ? f.bind(t) : f;
      },
    });
  return new Proxy(tx, {
    get(t, p: string) {
      if (p === "claimLine") return wrapModel("claimLine", ["update"]);
      if (p === "auditLog") return wrapModel("auditLog", ["create"]);
      if (p === "claimRemittanceLine") return wrapModel("claimRemittanceLine", ["create", "createMany"]);
      if (p === "claimSettlementEntry") return wrapModel("claimSettlementEntry", ["create"]);
      if (p === "outboxEvent") return wrapModel("outboxEvent", ["create"]);
      const v = t[p];
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}
const faulty = new Proxy(prisma, {
  get(t, p: string) {
    if (p === "$transaction") return (fn: any, opts?: any) => (t as any).$transaction((tx: any) => fn(wrapTx(tx)), opts);
    const v = (t as any)[p];
    return typeof v === "function" ? v.bind(t) : v;
  },
});
const svc = new ClaimsService(faulty as unknown as PrismaService);

type Ctx = { tenantId: string; clinicId: string; patientId: string; payerId: string; payer2Id: string; maker: JwtUser; checker: JwtUser; batchId: string; lines: Array<{ id: string; externalRef: string; amountClaimed: Prisma.Decimal }> };

async function mkTenant(label: string): Promise<Ctx> {
  const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
  const tenant = await prisma.tenant.create({ data: { name: `E2 ${label} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } });
  const tenantId = tenant.id;
  const clinic = await prisma.clinic.create({
    data: { tenantId, nameEn: `E2 ${label} ${stamp}`, nameAr: "فرع", country: base.country, city: base.city, addressEn: "S", addressAr: "ش", locationUrl: "https://maps.example/e2", timezone: base.timezone, phone: base.phone, email: `e2.${label}.${stamp}@example.com`, licenseNumber: `E2-${label}-${stamp}`, defaultCurrency: base.defaultCurrency },
  });
  const mkUser = async (n: string) => {
    const u = await prisma.user.create({ data: { tenantId, email: `e2.${label}.${n}.${stamp}@example.com`, passwordHash: "x", displayName: n, role: UserRole.FINANCE_OFFICER } });
    return { userId: u.id, tenantId, email: u.email, role: UserRole.FINANCE_OFFICER, additionalRoles: [] } as unknown as JwtUser;
  };
  const maker = await mkUser("maker");
  const checker = await mkUser("checker");
  const patient = await prisma.patient.create({ data: { tenantId, mrn: `E2-${label}-${stamp}`, firstNameEn: "Sara", lastNameEn: "Corp", gender: "F", phone: "+201055505002" } });
  const payer = await prisma.payerCompany.create({ data: { tenantId, nameEn: `TPA1 ${label} ${stamp}`, nameAr: "أ", contractRef: `T1-${label}-${stamp}` } });
  const payer2 = await prisma.payerCompany.create({ data: { tenantId, nameEn: `TPA2 ${label} ${stamp}`, nameAr: "ب", contractRef: `T2-${label}-${stamp}` } });
  for (let i = 1; i <= 40; i++) {
    await prisma.invoice.create({
      data: {
        tenantId, clinicId: clinic.id, patientId: patient.id, payerCompanyId: payer.id, invoiceNumber: `E2-${label}-${stamp}-${i}`, issueDate: new Date("2026-11-10T10:00:00Z"), currency: "EGP",
        backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "Sara Corp", clinicNameEn: clinic.nameEn, clinicNameAr: clinic.nameAr, clinicAddressEn: "S", clinicAddressAr: "ش", clinicPhone: clinic.phone, clinicEmail: clinic.email, clinicLicenseNumber: clinic.licenseNumber, vatPercentSnapshot: new Prisma.Decimal(0),
        lines: { create: [{ purpose: "VISIT", amountPaid: new Prisma.Decimal(100 * i), sortOrder: 0 }] },
      },
    });
  }
  const batch = await svc.createBatch(tenantId, maker, { payerCompanyId: payer.id, periodFrom: "2026-11-01", periodTo: "2026-11-30" });
  await svc.submitBatch(tenantId, maker, batch.id);
  const fresh = await svc.getBatch(tenantId, batch.id);
  return { tenantId, clinicId: clinic.id, patientId: patient.id, payerId: payer.id, payer2Id: payer2.id, maker, checker, batchId: batch.id, lines: fresh.lines.map((l: any) => ({ id: l.id, externalRef: l.externalRef, amountClaimed: l.amountClaimed })) };
}

describe("V4.2 claim remittance financial regression (real DB)", () => {
  let A: Ctx;
  let B: Ctx;
  let next = 0;
  let seq = 0;
  before(async () => { await prisma.$connect(); A = await mkTenant("FA"); B = await mkTenant("FB"); });
  after(async () => { await prisma.$disconnect(); });

  /** A fresh open claim line of tenant A. amount = whole EGP. */
  const take = () => { const l = A.lines[next++]!; return { ...l, amount: Number(l.amountClaimed) }; };
  const lineRow = (id: string) => prisma.claimLine.findUniqueOrThrow({ where: { id } });
  const paid = async (id: string) => Number((await lineRow(id)).amountPaid ?? 0);
  const entries = (claimLineId: string) => (prisma as any).claimSettlementEntry.findMany({ where: { claimLineId }, orderBy: { createdAt: "asc" } });
  const imp = async (externalRef: string, amount: number, o: { c?: Ctx; payerId?: string; currency?: string; reference?: string; batchId?: string } = {}) => {
    const c = o.c ?? A;
    const r = await svc.importRemittance(c.tenantId, c.maker, { payerCompanyId: o.payerId ?? c.payerId, reference: o.reference ?? `F-${seq++}-${stamp}`, ...(o.currency ? { currency: o.currency } : {}), ...(o.batchId ? { batchId: o.batchId } : {}), lines: [{ externalRef, amount }] });
    return r.results[0]!;
  };
  /** A receipt that needs a human (mismatching reference). */
  const review = async (amount: number, o: Parameters<typeof imp>[2] = {}) => (await imp(`TYPO-${seq}-${stamp}`, amount, o)).receiptId!;
  const propose = (receiptId: string, claimLineId: string, who = A.maker) =>
    svc.proposeReceiptResolution(A.tenantId, who, receiptId, { claimLineId, note: "checked against the payer statement", overrideRefMismatch: true }) as Promise<any>;
  const approve = (receiptId: string, proposalId: string, who = A.checker) => svc.approveReceiptResolution(A.tenantId, who, receiptId, { proposalId }) as Promise<any>;
  const settle = async (claimLineId: string, amount: number) => {
    const rid = await review(amount);
    const p = await propose(rid, claimLineId);
    await approve(rid, p.id);
    return rid;
  };
  const reverse = async (receiptId: string) => {
    const p = (await (svc as any).proposeReceiptReversal(A.tenantId, A.maker, receiptId, { reason: "payer clawback" })) as { id: string };
    return approve(receiptId, p.id);
  };
  const untouched = async (id: string) => {
    assert.equal(await paid(id), 0, "nothing was paid");
    assert.equal((await lineRow(id)).status, "SUBMITTED");
    assert.equal((await entries(id)).length, 0);
  };

  it("01 wrong tenant: neither the receipt nor the line of another tenant can be used", async () => {
    const l = take();
    const rid = await review(l.amount);
    await assert.rejects(propose(rid, B.lines[0]!.id), /not found/i);
    await assert.rejects(svc.proposeReceiptResolution(B.tenantId, B.maker, rid, { claimLineId: B.lines[0]!.id }), /not found/i);
    await untouched(l.id);
    assert.equal(Number((await lineRow(B.lines[0]!.id)).amountPaid ?? 0), 0);
  });

  it("02 wrong payer: a receipt from another payer cannot settle the line", async () => {
    const l = take();
    const rid = await review(l.amount, { payerId: A.payer2Id });
    await assert.rejects(propose(rid, l.id), /payer/i);
    await untouched(l.id);
  });

  it("03 wrong currency: a USD receipt cannot settle an EGP claim", async () => {
    const l = take();
    const rid = await review(l.amount, { currency: "USD" });
    await assert.rejects(propose(rid, l.id), /currency/i);
    await untouched(l.id);
  });

  it("04 wrong claim: a receipt imported for one batch cannot settle a line of another batch", async () => {
    const l = take();
    const other = await prisma.claimBatch.create({ data: { tenantId: A.tenantId, payerCompanyId: A.payerId, periodFrom: new Date("2026-10-01"), periodTo: new Date("2026-10-31"), status: "SUBMITTED", currency: "EGP" } });
    const rid = await review(l.amount, { batchId: other.id });
    await assert.rejects(propose(rid, l.id), /batch|claim/i);
    await untouched(l.id);
  });

  it("05 wrong claim line: a mismatching reference needs an explicit override", async () => {
    const l = take();
    const rid = await review(l.amount);
    await assert.rejects(svc.proposeReceiptResolution(A.tenantId, A.maker, rid, { claimLineId: l.id }), /reference/i);
    await untouched(l.id);
  });

  it("06 wrong receipt: a proposal of one receipt cannot approve another", async () => {
    const l = take();
    const r1 = await review(l.amount);
    const r2 = await review(l.amount);
    const p1 = await propose(r1, l.id);
    await propose(r2, l.id);
    await assert.rejects(approve(r2, p1.id), /proposal/i);
    await untouched(l.id);
  });

  it("07 partial settlement never marks the line PAID", async () => {
    const l = take();
    await settle(l.id, l.amount - 40);
    assert.equal(await paid(l.id), l.amount - 40);
    assert.equal((await lineRow(l.id)).status, "SUBMITTED");
    const batch = await prisma.claimBatch.findUniqueOrThrow({ where: { id: (await lineRow(l.id)).batchId } });
    assert.notEqual(batch.status, "PAID");
  });

  it("08 multiple partials accumulate; only the last one marks PAID (auto-match uses the outstanding balance)", async () => {
    const l = take();
    await settle(l.id, 30);
    await settle(l.id, 20);
    assert.equal(await paid(l.id), 50);
    assert.equal((await lineRow(l.id)).status, "SUBMITTED");
    const last = await imp(l.externalRef, l.amount - 50);
    assert.equal(last.state, "APPLIED");
    assert.equal(await paid(l.id), l.amount);
    assert.equal((await lineRow(l.id)).status, "PAID");
    assert.deepEqual((await entries(l.id)).map((e: any) => Number(e.amountMinor)), [3000, 2000, (l.amount - 50) * 100]);
  });

  it("09 overpayment is refused at propose, at approve and at auto-match", async () => {
    const l = take();
    const big = await review(l.amount + 1);
    await assert.rejects(propose(big, l.id), /outstanding/i);
    const r1 = await review(l.amount - 10);
    const r2 = await review(20);
    const p1 = await propose(r1, l.id);
    const p2 = await propose(r2, l.id);
    await approve(r1, p1.id);
    await assert.rejects(approve(r2, p2.id), /outstanding|changed/i);
    assert.equal(await paid(l.id), l.amount - 10);
    assert.notEqual((await imp(l.externalRef, l.amount)).state, "APPLIED", "a full amount must not auto-apply over a partial");
    assert.equal(await paid(l.id), l.amount - 10);
  });

  it("10 duplicate: the same remittance line settles once", async () => {
    const l = take();
    const reference = `DUP-${stamp}`;
    assert.equal((await imp(l.externalRef, l.amount, { reference })).state, "APPLIED");
    assert.equal((await imp(l.externalRef, l.amount, { reference })).state, "DUPLICATE");
    assert.equal((await entries(l.id)).length, 1);
    assert.equal(await paid(l.id), l.amount);
  });

  it("11 concurrent approvals settle exactly once", async () => {
    const l = take();
    const rid = await review(l.amount - 1);
    const p = await propose(rid, l.id);
    const runs = await Promise.allSettled(Array.from({ length: 5 }, () => approve(rid, p.id)));
    assert.equal(runs.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await paid(l.id), l.amount - 1);
    assert.equal((await entries(l.id)).length, 1);
  });

  it("12 conflicting replay is quarantined and never settles again", async () => {
    const l = take();
    const reference = `CONF-${stamp}`;
    await imp(l.externalRef, l.amount, { reference });
    const again = await imp(l.externalRef, l.amount + 7, { reference });
    assert.equal(again.reason, "PAYLOAD_CONFLICT");
    assert.equal(await paid(l.id), l.amount);
    assert.equal((await entries(l.id)).length, 1);
  });

  it("13 maker cannot be checker, for settlement or reversal", async () => {
    const l = take();
    const rid = await review(l.amount);
    const p = await propose(rid, l.id);
    await assert.rejects(approve(rid, p.id, A.maker), /maker|different/i);
    await untouched(l.id);
    await approve(rid, p.id);
    const rev = (await (svc as any).proposeReceiptReversal(A.tenantId, A.maker, rid, { reason: "x" })) as { id: string };
    await assert.rejects(approve(rid, rev.id, A.maker), /maker|different/i);
    assert.equal(await paid(l.id), l.amount);
  });

  it("14 a superseded proposal cannot be approved; versions are kept unchanged", async () => {
    const a = take();
    const b = take();
    const rid = await review(10);
    const p1 = await propose(rid, a.id);
    const p2 = await propose(rid, b.id);
    assert.equal(p2.version, p1.version + 1);
    await assert.rejects(approve(rid, p1.id), /superseded/i);
    await untouched(a.id);
    const kept = await (prisma as any).claimRemittanceProposal.findUniqueOrThrow({ where: { id: p1.id } });
    assert.equal(kept.claimLineId, a.id);
    assert.equal(kept.status, "SUPERSEDED");
    await assert.rejects((prisma as any).claimRemittanceProposal.update({ where: { id: p1.id }, data: { claimLineId: b.id } }), /immutable/i);
    await approve(rid, p2.id);
    assert.equal(await paid(b.id), 10);
  });

  it("15 a claim line changed after the proposal blocks approval; a revoked receipt cannot be approved", async () => {
    const l = take();
    const rid = await review(l.amount);
    const p = await propose(rid, l.id);
    await prisma.claimLine.update({ where: { id: l.id }, data: { amountApproved: new Prisma.Decimal(l.amount - 5) } });
    await assert.rejects(approve(rid, p.id), /changed/i);
    const m = take();
    const rid2 = await review(m.amount);
    const p2 = await propose(rid2, m.id);
    await (svc as any).revokeReceipt(A.tenantId, A.maker, rid2, { reason: "payer withdrew the advice" });
    await assert.rejects(approve(rid2, p2.id), /REJECTED|revoked|superseded/i);
    await assert.rejects(propose(rid2, m.id), /REJECTED|not reviewable/i);
    await untouched(m.id);
  });

  it("16 reversal writes a compensating entry and reopens the line; nothing is deleted", async () => {
    const l = take();
    const rid = (await imp(l.externalRef, l.amount)).receiptId!;
    await reverse(rid);
    assert.equal(await paid(l.id), 0);
    assert.equal((await lineRow(l.id)).status, "SUBMITTED");
    const es = await entries(l.id);
    assert.deepEqual(es.map((e: any) => [e.kind, Number(e.amountMinor)]), [["APPLY", l.amount * 100], ["REVERSAL", -l.amount * 100]]);
    await assert.rejects((prisma as any).claimSettlementEntry.delete({ where: { id: es[0].id } }), /append-only/i);
    await assert.rejects((prisma as any).claimSettlementEntry.update({ where: { id: es[0].id }, data: { amountMinor: BigInt(1) } }), /append-only/i);
    assert.equal((await prisma.claimRemittanceReceipt.findUniqueOrThrow({ where: { id: rid } })).state, "REVERSED");
  });

  it("17 duplicate reversal is refused", async () => {
    const l = take();
    const rid = await settle(l.id, 25);
    const p = (await (svc as any).proposeReceiptReversal(A.tenantId, A.maker, rid, { reason: "x" })) as { id: string };
    const runs = await Promise.allSettled([approve(rid, p.id), approve(rid, p.id), approve(rid, p.id)]);
    assert.equal(runs.filter((r) => r.status === "fulfilled").length, 1);
    await assert.rejects((svc as any).proposeReceiptReversal(A.tenantId, A.maker, rid, { reason: "x" }), /REVERSED/);
    assert.equal((await entries(l.id)).length, 2);
    assert.equal(await paid(l.id), 0);
  });

  const failureCase = (name: string, boundary: string) =>
    it(`${name} failure rolls back the whole settlement (import and approval)`, async () => {
      const l = take();
      const rid = await review(l.amount - 2);
      const p = await propose(rid, l.id);
      faults.failOn.add(boundary);
      await assert.rejects(approve(rid, p.id), /INJECTED_CRASH/);
      await untouched(l.id);
      assert.notEqual((await prisma.claimRemittanceReceipt.findUniqueOrThrow({ where: { id: rid } })).state, "APPLIED");
      const m = take();
      faults.failOn.add(boundary);
      await assert.rejects(imp(m.externalRef, m.amount), /INJECTED_CRASH/);
      await untouched(m.id);
    });
  failureCase("18 ledger", "claimSettlementEntry.create:after");
  failureCase("19 audit", "auditLog.create:after");
  failureCase("20 outbox", "outboxEvent.create:after");

  it("21 recovery: retry after a crash settles once, with one ledger entry and one outbox event; reconciliation is clean", async () => {
    const l = take();
    const reference = `REC-${stamp}`;
    faults.failOn.add("outboxEvent.create:before");
    await assert.rejects(imp(l.externalRef, l.amount, { reference }), /INJECTED_CRASH/);
    assert.equal((await imp(l.externalRef, l.amount, { reference })).state, "APPLIED");
    const es = await entries(l.id);
    assert.equal(es.length, 1);
    assert.equal(await prisma.outboxEvent.count({ where: { tenantId: A.tenantId, aggregateId: es[0].id } }), 1);
    const rec = await (svc as any).reconcileSettlements(A.tenantId, A.maker);
    const drift = rec.drift.filter((d: any) => d.claimLineId === l.id);
    assert.deepEqual(drift, []);
  });

  it("22 ageing counts only the outstanding balance, from the immutable submission date", async () => {
    const l = take();
    await settle(l.id, 60);
    const submittedAt = new Date(Date.now() - 45 * 86_400_000);
    await prisma.claimBatch.update({ where: { id: (await lineRow(l.id)).batchId }, data: { submittedAt } });
    await prisma.claimLine.update({ where: { id: l.id }, data: { rejectionReason: null } }); // touches updatedAt only
    const q = await (svc as any).insuranceQueues(A.tenantId, A.maker);
    const item = q.partiallyPaid.find((x: any) => x.claimLineId === l.id);
    assert.equal(item.outstanding, l.amount - 60);
    assert.equal(item.ageDays, 45);
    assert.equal(item.bucket, "31-60");
  });

  it("23 cross-vertical: an id or receipt that is not a Clinic claim of this tenant settles nothing", async () => {
    const rid = await review(10);
    await assert.rejects(propose(rid, "pharmacy_claim_123"), /not found/i);
    await assert.rejects(svc.approveReceiptResolution(A.tenantId, A.checker, "lab_receipt_123", { proposalId: "x" } as never), /not found/i);
    const l = take();
    assert.equal((await imp(l.externalRef, l.amount, { c: B })).state === "APPLIED", false);
    await untouched(l.id);
  });

  it("the control center lists overdue claim lines and waiting pre-approvals of this tenant only", async () => {
    const later = new Date(Date.now() + 40 * 86_400_000);
    const q = await (svc as any).insuranceQueues(A.tenantId, A.maker, later);
    const own = new Set(A.lines.map((l) => l.id));
    assert.ok(q.totals.overdue > 0 && q.overdue.every((l: any) => own.has(l.claimLineId) && l.ageDays >= 30 && l.outstanding > 0));
    assert.equal((await (svc as any).insuranceQueues(B.tenantId, B.maker)).totals.overdue, 0, "nothing is overdue on the day of submission");
    await prisma.insurancePreauthorisation.create({ data: { tenantId: B.tenantId, patientId: B.patientId, payerCompanyId: B.payerId, mode: "MANUAL", status: "SUBMITTED", currency: "EGP", totalMinor: 100, recordJson: {}, idempotencyKey: `q-${stamp}`, createdById: B.maker.userId } });
    assert.equal((await (svc as any).insuranceQueues(A.tenantId, A.maker)).totals.preauthorisations, 0);
    assert.equal((await (svc as any).insuranceQueues(B.tenantId, B.maker)).totals.preauthorisations, 1);
  });

  it("every money response is JSON serialisable (no BigInt)", async () => {
    const rid = await review(5);
    const l = take();
    const p = await propose(rid, l.id);
    JSON.stringify(p);
    JSON.stringify(await svc.listReviewReceipts(A.tenantId, A.maker, {}));
    JSON.stringify(await (svc as any).insuranceQueues(A.tenantId, A.maker));
    JSON.stringify(await approve(rid, p.id));
  });

  it("a part-paid line cannot be rejected over the money already received", async () => {
    const l = take();
    await settle(l.id, 15);
    await assert.rejects(svc.rejectLine(A.tenantId, A.maker, l.id, "late denial"), /reverse/i);
    assert.equal(await paid(l.id), 15);
  });

  it("manual statement import (CSV) goes through the same durable path and is replay-safe", async () => {
    const l = take();
    const body = { payerCompanyId: A.payerId, reference: `CSV-${stamp}`, csvText: `externalRef,amount\n${l.externalRef},${l.amount}\n` };
    const first = await (svc as any).importStatementCsv(A.tenantId, A.maker, body);
    assert.equal(first.results[0].state, "APPLIED");
    const second = await (svc as any).importStatementCsv(A.tenantId, A.maker, body);
    assert.equal(second.results[0].state, "DUPLICATE");
    await assert.rejects((svc as any).importStatementCsv(A.tenantId, A.maker, { ...body, csvText: "externalRef,amount\nabc,notmoney\n" }), /row 2/i);
  });
});
