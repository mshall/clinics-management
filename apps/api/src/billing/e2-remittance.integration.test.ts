// V4.1 Phase E2 — durable, atomic remittance processing against a real database.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Prisma, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import type { PrismaService } from "../prisma/prisma.service";
import { ClaimsService } from "./claims.service";
import { createPrismaClient } from "../prisma/create-prisma-client";

const prisma = createPrismaClient();
const stamp = Date.now();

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
  for (let i = 1; i <= 6; i++) {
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

describe("E2 durable atomic remittance (real DB)", () => {
  let A: Ctx;
  let B: Ctx;
  before(async () => { await prisma.$connect(); A = await mkTenant("A"); B = await mkTenant("B"); });
  after(async () => {
    for (const c of [A, B]) {
      if (!c) continue;
      await prisma.claimRemittanceReceipt.deleteMany({ where: { tenantId: c.tenantId } }).catch(() => undefined);
      await prisma.claimRemittance.deleteMany({ where: { tenantId: c.tenantId } }).catch(() => undefined);
      await prisma.claimLine.deleteMany({ where: { tenantId: c.tenantId } }).catch(() => undefined);
      await prisma.claimBatch.deleteMany({ where: { tenantId: c.tenantId } }).catch(() => undefined);
      await prisma.outboxEvent.deleteMany({ where: { tenantId: c.tenantId } }).catch(() => undefined);
      await prisma.auditLog.deleteMany({ where: { tenantId: c.tenantId } }).catch(() => undefined);
      await prisma.tenant.delete({ where: { id: c.tenantId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  const lineOf = (c: Ctx, i: number) => c.lines[i]!;
  const amt = (l: { amountClaimed: Prisma.Decimal }) => Number(l.amountClaimed);
  const status = async (id: string) => (await prisma.claimLine.findUniqueOrThrow({ where: { id } })).status;
  const receipts = (c: Ctx) => prisma.claimRemittanceReceipt.findMany({ where: { tenantId: c.tenantId } });

  it("amount-only is never auto-settlement: SUGGESTED, claim line untouched, receipt reviewable", async () => {
    const l = lineOf(A, 0);
    const r = await svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: A.payerId, reference: `AMT-${stamp}`, lines: [{ externalRef: "SOMETHING-ELSE", amount: amt(l) }] });
    assert.equal(r.results[0]!.state, "SUGGESTED");
    assert.equal(await status(l.id), "SUBMITTED");
    assert.equal(r.matchedCount, 0);
    const rec = (await receipts(A)).find((x) => x.externalRef === "SOMETHING-ELSE")!;
    assert.equal(rec.state, "SUGGESTED");
  });

  it("exact ref+amount settles once; an identical replay is DUPLICATE with no second effect", async () => {
    const l = lineOf(A, 1);
    const body = { payerCompanyId: A.payerId, reference: `EX-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) }] };
    const first = await svc.importRemittance(A.tenantId, A.maker, body);
    assert.equal(first.results[0]!.state, "APPLIED");
    assert.equal(await status(l.id), "PAID");
    const before = await prisma.claimLine.findUniqueOrThrow({ where: { id: l.id } });
    const second = await svc.importRemittance(A.tenantId, A.maker, body);
    assert.equal(second.results[0]!.state, "DUPLICATE");
    const after = await prisma.claimLine.findUniqueOrThrow({ where: { id: l.id } });
    assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime(), "replay must not touch the claim line");
    assert.equal((await receipts(A)).filter((x) => x.externalRef === l.externalRef && x.state === "APPLIED").length, 1);
    assert.equal(await prisma.claimRemittance.count({ where: { tenantId: A.tenantId, reference: `EX-${stamp}` } }), 1, "one header per reference");
  });

  it("same source identity with a corrected amount is quarantined as a conflict, never a second payment", async () => {
    const l = lineOf(A, 1);
    const r = await svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: A.payerId, reference: `EX-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) + 5 }] });
    assert.equal(r.results[0]!.state, "NEEDS_REVIEW");
    assert.equal(r.results[0]!.reason, "PAYLOAD_CONFLICT");
    const rec = (await receipts(A)).find((x) => x.externalRef === l.externalRef && x.state === "APPLIED")!;
    assert.equal(rec.conflictCount, 1);
    assert.equal(Number((await prisma.claimLine.findUniqueOrThrow({ where: { id: l.id } })).amountPaid), amt(l));
  });

  it("DB unique constraint: a second receipt row with the same (tenant, sourceKey) cannot exist", async () => {
    const rec = (await receipts(A))[0]!;
    await assert.rejects(
      prisma.claimRemittanceReceipt.create({ data: { tenantId: rec.tenantId, payerCompanyId: rec.payerCompanyId, sourceKey: rec.sourceKey, payloadHash: "v1:x", remittanceRef: "x", lineRef: "x", externalRef: "x", amountMinor: BigInt(1), currency: "EGP", state: "RECEIVED" } }),
      /Unique constraint|P2002/,
    );
  });

  it("concurrent identical imports: exactly one APPLIED, the rest DUPLICATE, one claim effect", async () => {
    const l = lineOf(A, 2);
    const body = { payerCompanyId: A.payerId, reference: `CC-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) }] };
    const runs = await Promise.all(Array.from({ length: 6 }, () => svc.importRemittance(A.tenantId, A.maker, body)));
    const states = runs.map((r) => r.results[0]!.state).sort();
    assert.deepEqual(states, ["APPLIED", "DUPLICATE", "DUPLICATE", "DUPLICATE", "DUPLICATE", "DUPLICATE"]);
    assert.equal((await receipts(A)).filter((x) => x.externalRef === l.externalRef).length, 1);
  });

  it("two different remittances racing for one claim line: only one settles, the other needs review", async () => {
    const l = lineOf(A, 3);
    const mk = (n: string) => svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: A.payerId, reference: `RACE-${n}-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) }] });
    const [x, y] = await Promise.all([mk("1"), mk("2")]);
    const states = [x.results[0]!.state, y.results[0]!.state].sort();
    assert.deepEqual(states, ["APPLIED", "NEEDS_REVIEW"]);
  });

  for (const boundary of ["claimLine.update:before", "claimLine.update:after", "claimRemittanceLine.create:after", "auditLog.create:before", "auditLog.create:after"]) {
    it(`crash at ${boundary}: whole line rolls back; retry settles exactly once`, async () => {
      const idx = { "claimLine.update:before": 4, "claimLine.update:after": 5 } as Record<string, number>;
      // use the dedicated crash claim lines created below to stay independent
      const l = await crashLine(boundary);
      const body = { payerCompanyId: A.payerId, reference: `CR-${boundary}-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) }] };
      faults.failOn.add(boundary);
      await assert.rejects(svc.importRemittance(A.tenantId, A.maker, body), /INJECTED_CRASH/);
      assert.equal(await status(l.id), "SUBMITTED", "claim untouched after crash");
      assert.equal((await receipts(A)).filter((x) => x.externalRef === l.externalRef).length, 0, "no orphan receipt after rollback");
      const retry = await svc.importRemittance(A.tenantId, A.maker, body);
      assert.equal(retry.results[0]!.state, "APPLIED");
      assert.equal(await status(l.id), "PAID");
      void idx;
    });
  }

  it("suggested rows stay reviewable; maker-checker settles once; maker cannot check", async () => {
    const l = lineOf(A, 0);
    const rec = (await receipts(A)).find((x) => x.externalRef === "SOMETHING-ELSE")!;
    await assert.rejects(svc.approveReceiptResolution(A.tenantId, A.maker, rec.id, { proposalId: "none" }), /maker step/i);
    const p = await svc.proposeReceiptResolution(A.tenantId, A.maker, rec.id, { claimLineId: l.id, note: "payer confirmed by phone", overrideRefMismatch: true });
    await assert.rejects(svc.approveReceiptResolution(A.tenantId, A.maker, rec.id, { proposalId: p.id }), /maker|different/i);
    assert.equal(await status(l.id), "SUBMITTED");
    const done = await svc.approveReceiptResolution(A.tenantId, A.checker, rec.id, { proposalId: p.id });
    assert.equal(done.state, "APPLIED");
    assert.equal(await status(l.id), "PAID");
    await assert.rejects(svc.approveReceiptResolution(A.tenantId, A.checker, rec.id, { proposalId: p.id }), /APPLIED|not reviewable|already/i);
  });

  it("unmatched references and short payments are reviewable, never consumed", async () => {
    const l = lineOf(A, 4);
    const r = await svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: A.payerId, reference: `SH-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) - 10 }, { externalRef: "GHOST", amount: 1.23 }] });
    assert.deepEqual(r.results.map((x) => x.state), ["SUGGESTED", "NEEDS_REVIEW"]);
    assert.equal(await status(l.id), "SUBMITTED");
    const list = await svc.listReviewReceipts(A.tenantId, A.maker, {});
    assert.ok(list.length >= 2);
  });

  it("tenants, payers and currencies are isolated", async () => {
    // tenant B has the same invoice numbers shape but its own claim lines; A's remittance cannot touch B
    const lb = lineOf(B, 0);
    const rA = await svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: A.payerId, reference: `ISO-${stamp}`, lines: [{ externalRef: lb.externalRef, amount: amt(lb) }] });
    assert.notEqual(rA.results[0]!.state, "APPLIED");
    assert.equal(await status(lb.id), "SUBMITTED");
    // payer in the same tenant but different payer company
    await assert.rejects(svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: B.payerId, reference: "X", lines: [{ externalRef: "a", amount: 1 }] }), /Payer company not found/);
    // wrong currency never matches
    const l = lineOf(B, 1);
    const rUsd = await svc.importRemittance(B.tenantId, B.maker, { payerCompanyId: B.payerId, reference: `USD-${stamp}`, currency: "USD", lines: [{ externalRef: l.externalRef, amount: amt(l) }] });
    assert.notEqual(rUsd.results[0]!.state, "APPLIED");
    assert.equal(await status(l.id), "SUBMITTED");
    // same ref + amount in the right tenant/currency still settles independently
    const rB = await svc.importRemittance(B.tenantId, B.maker, { payerCompanyId: B.payerId, reference: `ISO-${stamp}`, lines: [{ externalRef: l.externalRef, amount: amt(l) }] });
    assert.equal(rB.results[0]!.state, "APPLIED");
  });

  it("rejects invalid money: negative, NaN, sub-minor precision", async () => {
    for (const amount of [-1, Number.NaN, 1.005]) {
      await assert.rejects(svc.importRemittance(A.tenantId, A.maker, { payerCompanyId: A.payerId, reference: `BAD-${stamp}`, lines: [{ externalRef: "z", amount }] }), /amount/i);
    }
  });

  // dedicated claim lines for the crash tests (so earlier tests cannot consume them)
  const crashLines = new Map<string, { id: string; externalRef: string; amountClaimed: Prisma.Decimal }>();
  async function crashLine(key: string) {
    const hit = crashLines.get(key);
    if (hit) return hit;
    const inv = await prisma.invoice.create({
      data: {
        tenantId: A.tenantId, clinicId: A.clinicId, patientId: A.patientId, payerCompanyId: A.payerId, invoiceNumber: `E2-CR-${crashLines.size}-${stamp}`, issueDate: new Date("2026-11-12T10:00:00Z"), currency: "EGP",
        backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "Sara Corp", clinicNameEn: "B", clinicNameAr: "ف", clinicAddressEn: "S", clinicAddressAr: "ش", clinicPhone: "+20100000000", clinicEmail: `e2.cr.${crashLines.size}.${stamp}@example.com`, clinicLicenseNumber: `E2CR-${crashLines.size}-${stamp}`, vatPercentSnapshot: new Prisma.Decimal(0),
        lines: { create: [{ purpose: "VISIT", amountPaid: new Prisma.Decimal(777 + crashLines.size), sortOrder: 0 }] },
      },
    });
    const b = await svc.createBatch(A.tenantId, A.maker, { payerCompanyId: A.payerId, periodFrom: "2026-11-01", periodTo: "2026-11-30", invoiceIds: [inv.id] });
    await svc.submitBatch(A.tenantId, A.maker, b.id);
    const l = (await svc.getBatch(A.tenantId, b.id)).lines[0]!;
    const v = { id: l.id, externalRef: l.externalRef, amountClaimed: l.amountClaimed };
    crashLines.set(key, v);
    return v;
  }
});
