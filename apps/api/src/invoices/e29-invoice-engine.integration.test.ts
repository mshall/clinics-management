/**
 * E29 Billing and Invoicing (Phase 0 estimate-engine test pass): the Clinic invoice engine against real Postgres and the real service.
 * A fresh organisation per run (seeded organisations are never written to). Properties:
 *   1. an invoice total is exactly the sum of its lines, to the cent, and lines keep their order
 *   2. invoice numbers are unique per clinic and sequential even when many invoices are generated at the same moment (no lost request)
 *   3. tenant isolation: another organisation cannot read, list or invoice this organisation's encounter
 *   4. authorization: a role outside the generate set is refused; exactly one of encounterId/operationId is required; a line needs a purpose
 *   5. an invoice is a printout (ADR-011): creating one posts no revenue and changes no clinical state of the encounter
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { InvoicesService } from "./invoices.service";

const prisma = createPrismaClient();
const svc = prisma as unknown as PrismaService;
const invoices = new InvoicesService(svc, {} as never);
const stamp = Date.now();

type Org = { tenantId: string; clinicId: string; patientId: string; encounterId: string; desk: JwtUser; doctor: JwtUser };

async function makeOrg(tag: string): Promise<Org> {
  const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
  const tenantId = (await prisma.tenant.create({ data: { name: `E29 ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
  const clinicId = (await prisma.clinic.create({ data: { tenantId, nameEn: `E29 ${tag} Branch`, nameAr: "فرع", country: base.country, city: base.city, addressEn: "Street", addressAr: "شارع", locationUrl: "https://maps.example/e29", timezone: base.timezone, phone: base.phone, email: `e29.${tag}.${stamp}@example.com`, licenseNumber: `E29-${tag}-${stamp}`, defaultCurrency: base.defaultCurrency } as never })).id;
  const mk = async (role: UserRole, t: string) => {
    const u = await prisma.user.create({ data: { tenantId, email: `e29.${tag}.${t}.${stamp}@example.com`, passwordHash: "x", displayName: t, role } });
    return { userId: u.id, tenantId, email: u.email, role, additionalRoles: [] } as unknown as JwtUser;
  };
  const desk = await mk(UserRole.RECEPTIONIST, "desk");
  const doctor = await mk(UserRole.PHYSICIAN, "dr");
  const patientId = (await prisma.patient.create({ data: { tenantId, mrn: `E29-${tag}-${stamp}`, firstNameEn: "Invoice", lastNameEn: tag, gender: "UNKNOWN", phone: "+201055529001" } })).id;
  const encounterId = (await prisma.encounter.create({ data: { tenantId, clinicId, patientId, clinicianId: doctor.userId, visitType: "Outpatient", status: "DRAFT", visitFeeAmount: 300, visitFeeCurrency: "EGP" } as never })).id;
  return { tenantId, clinicId, patientId, encounterId, desk, doctor };
}

describe("E29 invoice engine (real Postgres, fresh organisations)", () => {
  let A: Org;
  let B: Org;
  before(async () => {
    await prisma.$connect();
    A = await makeOrg("A");
    B = await makeOrg("B");
  });
  after(async () => {
    for (const o of [A, B]) {
      if (!o) continue;
      await prisma.auditLog.deleteMany({ where: { tenantId: o.tenantId } }).catch(() => undefined);
      await prisma.tenant.delete({ where: { id: o.tenantId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("total is exactly the sum of the lines to the cent and line order is kept", async () => {
    const inv = await invoices.create(A.tenantId, { encounterId: A.encounterId, lines: [{ purpose: "Consultation", amountPaid: 33.33 }, { purpose: "Lab", amountPaid: 33.33 }, { purpose: "Dressing", amountPaid: 33.34 }] } as never, A.desk);
    assert.equal(Math.round(Number(inv.totalAmount) * 100), 10000);
    assert.deepEqual(inv.lines.map((l) => l.purpose), ["Consultation", "Lab", "Dressing"]);
    assert.deepEqual(inv.lines.map((l) => l.sortOrder), [0, 1, 2]);
  });

  it("an empty-purpose line is refused and nothing is stored", async () => {
    const before = await prisma.invoice.count({ where: { tenantId: A.tenantId } });
    await assert.rejects(() => invoices.create(A.tenantId, { encounterId: A.encounterId, lines: [{ purpose: "   ", amountPaid: 10 }] } as never, A.desk), /purpose/i);
    assert.equal(await prisma.invoice.count({ where: { tenantId: A.tenantId } }), before);
  });

  it("exactly one of encounterId / operationId is required", async () => {
    await assert.rejects(() => invoices.create(A.tenantId, { lines: [{ purpose: "x", amountPaid: 1 }] } as never, A.desk), /exactly one/i);
    await assert.rejects(() => invoices.create(A.tenantId, { encounterId: A.encounterId, operationId: "op", lines: [{ purpose: "x", amountPaid: 1 }] } as never, A.desk), /exactly one/i);
  });

  it("concurrent generation: every request succeeds with a distinct, gap-free number per clinic", async () => {
    const N = 8;
    const results = await Promise.allSettled(Array.from({ length: N }, (_, i) => invoices.create(A.tenantId, { encounterId: A.encounterId, lines: [{ purpose: `Concurrent ${i}`, amountPaid: 10 + i }] } as never, A.desk)));
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    assert.equal(failed.length, 0, `${failed.length}/${N} concurrent invoice requests failed: ${failed.map((f) => String(f.reason?.message ?? f.reason).slice(0, 80)).join(" | ")}`);
    const rows = await prisma.invoice.findMany({ where: { tenantId: A.tenantId, clinicId: A.clinicId }, select: { invoiceNumber: true }, orderBy: { invoiceNumber: "asc" } });
    const numbers = rows.map((r) => r.invoiceNumber);
    assert.equal(new Set(numbers).size, numbers.length, "duplicate invoice numbers");
    const seqs = numbers.map((n) => Number(n.split("-").pop())).sort((a, b) => a - b);
    assert.deepEqual(seqs, seqs.map((_, i) => i + 1), "sequence has gaps");
  });

  it("tenant isolation: B cannot read, list or invoice A's encounter, and B's numbering is independent", async () => {
    const mine = await invoices.create(A.tenantId, { encounterId: A.encounterId, lines: [{ purpose: "Iso", amountPaid: 5 }] } as never, A.desk);
    await assert.rejects(() => invoices.getOne(B.tenantId, mine.id, B.desk), /not found/i);
    const leaked = await invoices.list(B.tenantId, B.desk, { encounterId: A.encounterId }).then((r) => r.map((i) => i.id), (e: { status?: number }) => (e.status === 404 ? [] : Promise.reject(e)));
    assert.deepEqual(leaked, [], "B listed A's invoices");
    await assert.rejects(() => invoices.create(B.tenantId, { encounterId: A.encounterId, lines: [{ purpose: "x", amountPaid: 1 }] } as never, B.desk), /not found/i);
    const b1 = await invoices.create(B.tenantId, { encounterId: B.encounterId, lines: [{ purpose: "B", amountPaid: 1 }] } as never, B.desk);
    assert.match(b1.invoiceNumber, /^INV-\d{4}-0001$/);
  });

  it("a role outside the generate set is refused", async () => {
    const nurse = { ...A.desk, role: UserRole.NURSE } as JwtUser;
    await assert.rejects(() => invoices.create(A.tenantId, { encounterId: A.encounterId, lines: [{ purpose: "x", amountPaid: 1 }] } as never, nurse), /permission/i);
  });

  it("an invoice is a printout: it posts no revenue and leaves the encounter unchanged (ADR-011)", async () => {
    const enc0 = await prisma.encounter.findUniqueOrThrow({ where: { id: A.encounterId } });
    const rev0 = await prisma.revenueEntry.count({ where: { tenantId: A.tenantId } });
    await invoices.create(A.tenantId, { encounterId: A.encounterId, lines: [{ purpose: "Printout", amountPaid: 99 }] } as never, A.desk);
    const enc1 = await prisma.encounter.findUniqueOrThrow({ where: { id: A.encounterId } });
    assert.equal(enc1.status, enc0.status);
    assert.equal(String(enc1.visitFeeAmount), String(enc0.visitFeeAmount));
    assert.equal(await prisma.revenueEntry.count({ where: { tenantId: A.tenantId } }), rev0);
  });
});
