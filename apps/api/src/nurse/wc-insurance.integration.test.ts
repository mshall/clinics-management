/**
 * FC-WC S06 for every clinic (contracts 1.62.0 clinic.insurance_claims), next to the existing payer register (real Postgres):
 * eligibility MANUAL needs the payer's answer, MOCK is deterministic, REAL refused; the share estimate uses the contracted price and the latest usable answer
 * (parts sum exactly); pre-authorisation follows the engine's states, idempotent on the key, approvals never above the request, parallel moves serialised;
 * the denial report reads existing claim lines without changing them; Nurse organisations and the flag OFF are refused; another organisation's payer is unknown.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PlanKey, Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { WcInsuranceService } from "./wc-insurance.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const code = async (x: Promise<unknown>) => {
  try {
    await x;
    return "OK";
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("S06 insurance for every clinic: eligibility, share estimate, pre-authorisation, denials (MANUAL/MOCK)", () => {
  let g: World, other: World, nurse: World;
  let svc: WcInsuranceService, off: WcInsuranceService;
  let payerId = "", otherPayerId = "", itemId = "";
  before(async () => {
    await prisma.$connect();
    g = await buildWorld(prisma, `${suffix}ig`, { plan: PlanKey.ENTERPRISE });
    other = await buildWorld(prisma, `${suffix}io`, { plan: PlanKey.ENTERPRISE });
    nurse = await buildWorld(prisma, `${suffix}in`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
    payerId = (await prisma.payerCompany.create({ data: { tenantId: g.tenantId, nameEn: `Acme TPA ${suffix}`, nameAr: "أكمي" } })).id;
    otherPayerId = (await prisma.payerCompany.create({ data: { tenantId: other.tenantId, nameEn: `Other TPA ${suffix}`, nameAr: "أخرى" } })).id;
    itemId = (await prisma.serviceCatalogItem.create({ data: { tenantId: g.tenantId, code: `CONS-${suffix}`, nameEn: "Consultation", nameAr: "كشف" } })).id;
    await prisma.contractServicePrice.create({ data: { tenantId: g.tenantId, payerCompanyId: payerId, catalogItemId: itemId, amount: new Prisma.Decimal("333.33"), currency: "EGP", effectiveFrom: new Date("2026-01-01"), patientCopayPercent: new Prisma.Decimal("10") } });
    svc = new WcInsuranceService(p, new AuditService(p), (await buildKit(prisma)).flags);
    off = new WcInsuranceService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ off: ["clinic.insurance_claims"] }))).flags);
  });
  after(async () => {
    for (const w of [g, other, nurse]) await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("scope: flag OFF is FEATURE_DISABLED, a Nurse organisation is out of scope, clinicians cannot record, another organisation's payer is unknown, REAL is refused", async () => {
    const base = { patientId: g.patient.id, payerCompanyId: payerId, mode: "MANUAL", manual: { status: "ELIGIBLE", coveragePercent: 80 } };
    assert.equal(await code(off.eligibilityRecord(g.tenantId, g.admin.jwt, base)), "FEATURE_DISABLED");
    assert.equal(await code(svc.eligibilityRecord(nurse.tenantId, nurse.admin.jwt, { ...base, patientId: nurse.patient.id })), "VERTICAL_SCOPE_REQUIRED");
    assert.equal(await code(svc.eligibilityRecord(g.tenantId, g.clinician.jwt, base)), "INSURANCE_ROLE_REQUIRED");
    assert.equal(await code(svc.eligibilityRecord(g.tenantId, g.admin.jwt, { ...base, payerCompanyId: otherPayerId })), "PAYER_NOT_FOUND");
    assert.equal(await code(svc.eligibilityRecord(g.tenantId, g.admin.jwt, { ...base, mode: "REAL" })), "REAL_PAYER_DISABLED");
    assert.equal(await code(svc.eligibilityRecord(g.tenantId, g.admin.jwt, { ...base, manual: undefined as never })), "PAYER_ANSWER_REQUIRED");
  });

  it("eligibility and estimate: no answer means the patient pays all; MOCK member ending 5 is PARTIAL; a MANUAL 80% answer with the contract's 10% copay splits exactly", async () => {
    const noAnswer = await svc.estimate(g.tenantId, { patientId: g.patient.id, payerCompanyId: payerId, catalogItemId: itemId });
    assert.equal(noAnswer.reason, "ELIGIBILITY_NOT_USABLE");
    assert.deepEqual("share" in noAnswer ? noAnswer.share : null, { payerMinor: 0, patientMinor: 33333 });
    const mock = await svc.eligibilityRecord(g.tenantId, g.admin.jwt, { patientId: g.patient.id, payerCompanyId: payerId, mode: "MOCK", memberRef: "M-1005" });
    assert.equal(mock.status, "PARTIAL");
    await svc.eligibilityRecord(g.tenantId, g.admin.jwt, { patientId: g.patient.id, payerCompanyId: payerId, mode: "MANUAL", manual: { status: "ELIGIBLE", coveragePercent: 80 } });
    const est = await svc.estimate(g.tenantId, { patientId: g.patient.id, payerCompanyId: payerId, catalogItemId: itemId });
    assert.equal(est.contracted, true);
    const share = "share" in est ? est.share! : { payerMinor: -1, patientMinor: -1 };
    assert.equal(share.payerMinor + share.patientMinor, 33333, "parts sum to the contracted price");
    assert.equal(share.payerMinor, 26666, "80% coverage (below the contract's 90%) rounded down for the payer");
    const none = await svc.estimate(g.tenantId, { patientId: g.patient.id, payerCompanyId: payerId, catalogItemId: itemId, on: "2025-06-01" });
    assert.equal(none.reason, "NO_CONTRACTED_PRICE");
    assert.equal((await svc.eligibilityList(g.tenantId, g.patient.id)).items.length, 2);
  });

  it("pre-authorisation: idempotent on the key (also in parallel), engine states only, approval never above the request, parallel decisions serialised", async () => {
    const body = { patientId: g.patient.id, payerCompanyId: payerId, mode: "MANUAL", items: [{ catalogItemId: itemId, quantity: 1, amountMinor: 50000 }], idempotencyKey: `pa-${suffix}` };
    const [a, b] = await Promise.all([svc.preauthCreate(g.tenantId, g.admin.jwt, body), svc.preauthCreate(g.tenantId, g.admin.jwt, body)]);
    assert.equal(a.preauthId, b.preauthId);
    assert.equal(await prisma.insurancePreauthorisation.count({ where: { tenantId: g.tenantId } }), 1);
    assert.equal(await code(svc.preauthCreate(g.tenantId, g.admin.jwt, { ...body, idempotencyKey: `pa2-${suffix}`, items: [{ catalogItemId: "nope", quantity: 1, amountMinor: 1 }] })), "SERVICE_NOT_FOUND");
    const id = a.preauthId;
    assert.notEqual(await code(svc.preauthMove(g.tenantId, g.admin.jwt, id, { to: "APPROVED", approvedMinor: [50000] })), "OK", "cannot approve a draft");
    await svc.preauthMove(g.tenantId, g.admin.jwt, id, { to: "SUBMITTED" });
    assert.equal(await code(svc.preauthMove(g.tenantId, g.admin.jwt, id, { to: "PARTIALLY_APPROVED", approvedMinor: [60000] })), "APPROVAL_ABOVE_REQUEST");
    const par = await Promise.all([svc.preauthMove(g.tenantId, g.admin.jwt, id, { to: "PARTIALLY_APPROVED", approvedMinor: [30000], payerReference: "AUTH-77", validUntil: "2027-03-01" }), svc.preauthMove(g.tenantId, g.admin.jwt, id, { to: "REJECTED" })].map((x) => code(x)));
    assert.equal(par.filter((x) => x === "OK").length, 1, JSON.stringify(par));
    const row = await prisma.insurancePreauthorisation.findUniqueOrThrow({ where: { id } });
    assert.ok(["PARTIALLY_APPROVED", "REJECTED"].includes(row.status));
    if (row.status === "PARTIALLY_APPROVED") assert.equal(row.approvedMinor, 30000);
    assert.equal((await svc.preauthList(g.tenantId, g.patient.id)).items.length, 1);
  });

  it("denials: rejected lines by reason, partial approvals and short payments from the existing claim lines, which stay unchanged", async () => {
    const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: g.clinicId } });
    const batch = await prisma.claimBatch.create({ data: { tenantId: g.tenantId, payerCompanyId: payerId, periodFrom: new Date("2026-11-01"), periodTo: new Date("2026-11-30"), status: "SUBMITTED", currency: "EGP" } });
    const mk = async (n: number, data: Partial<Prisma.ClaimLineUncheckedCreateInput>) => {
      const inv = await prisma.invoice.create({ data: { tenantId: g.tenantId, clinicId: g.clinicId, patientId: g.patient.id, invoiceNumber: `INS-${suffix}-${n}`, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "x", clinicNameEn: clinic.nameEn, clinicNameAr: clinic.nameAr, clinicAddressEn: "a", clinicAddressAr: "a", clinicPhone: "1", clinicEmail: "e@x.test", clinicLicenseNumber: "L", lines: { create: [{ purpose: "Consultation", amountPaid: 100 }] } } });
      return prisma.claimLine.create({ data: { tenantId: g.tenantId, batchId: batch.id, invoiceId: inv.id, patientId: g.patient.id, externalRef: inv.invoiceNumber, amountClaimed: new Prisma.Decimal("100"), ...data } as Prisma.ClaimLineUncheckedCreateInput });
    };
    await mk(1, { status: "REJECTED", rejectionReason: "NOT_COVERED" });
    await mk(2, { status: "ACCEPTED", amountApproved: new Prisma.Decimal("60") });
    await mk(3, { status: "PAID", amountApproved: new Prisma.Decimal("100"), amountPaid: new Prisma.Decimal("90") });
    const before = await prisma.claimLine.findMany({ where: { batchId: batch.id }, orderBy: { id: "asc" } });
    assert.equal(await code(svc.denials(g.tenantId, { from: "2020-01-01", to: "2026-12-31" })), 400, "at most a year");
    const d = await svc.denials(g.tenantId, {});
    assert.equal(d.rejected.count, 1);
    assert.equal(d.rejected.byCode.NOT_COVERED?.amountMinor, 10000);
    assert.equal(d.partial.count, 1);
    assert.equal(d.shortPaid.count, 1);
    assert.deepEqual(await prisma.claimLine.findMany({ where: { batchId: batch.id }, orderBy: { id: "asc" } }), before, "the existing claim lines are untouched");
  });
});
