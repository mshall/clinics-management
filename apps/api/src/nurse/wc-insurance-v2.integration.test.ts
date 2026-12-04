/**
 * CM06 on a real database (own organisations): flag OFF refuses; each payer gets one default plan (idempotent); plans are manager-only and validated;
 * the estimate takes the plan price before the payer price, applies the contract copay to a payer price, excludes services and flags pre-authorisation;
 * coverage at check-in reads the primary card and the latest usable answer (MOCK by member number, REAL refused); the denial queue codes and ages the
 * existing rejected claim lines without changing them.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PlanKey, Prisma, UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { WcInsuranceService } from "./wc-insurance.service";
import { WcInsuranceV2Service } from "./wc-insurance-v2.service";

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

describe("CM06 insurance v2: plans, estimate by plan, coverage at check-in, denial queue", () => {
  let g: World, other: World;
  let v2: WcInsuranceV2Service, off: WcInsuranceV2Service;
  let payerId = "", itemId = "", item2 = "", otherPayer = "";
  const reception = { userId: "", tenantId: "", email: "r@x.test", role: UserRole.RECEPTIONIST, additionalRoles: [], isTenantOwner: false } as never as import("../auth/jwt-user").JwtUser;
  before(async () => {
    await prisma.$connect();
    g = await buildWorld(prisma, `${suffix}v2`, { plan: PlanKey.ENTERPRISE });
    other = await buildWorld(prisma, `${suffix}vo`, { plan: PlanKey.ENTERPRISE });
    payerId = (await prisma.payerCompany.create({ data: { tenantId: g.tenantId, nameEn: `Acme ${suffix}`, nameAr: "أكمي" } })).id;
    otherPayer = (await prisma.payerCompany.create({ data: { tenantId: other.tenantId, nameEn: `Other ${suffix}` } })).id;
    itemId = (await prisma.serviceCatalogItem.create({ data: { tenantId: g.tenantId, code: `CONS-${suffix}`, nameEn: "Consultation", nameAr: "كشف" } })).id;
    item2 = (await prisma.serviceCatalogItem.create({ data: { tenantId: g.tenantId, code: `MRI-${suffix}`, nameEn: "MRI", nameAr: "رنين" } })).id;
    await prisma.contractServicePrice.create({ data: { tenantId: g.tenantId, payerCompanyId: payerId, catalogItemId: itemId, amount: new Prisma.Decimal("1000.00"), currency: "EGP", effectiveFrom: new Date("2026-01-01"), patientCopayPercent: new Prisma.Decimal("10") } });
    const r = await prisma.user.create({ data: { tenantId: g.tenantId, email: `rec-${suffix}@x.test`, passwordHash: "x", role: UserRole.RECEPTIONIST, displayName: "Rec" } });
    Object.assign(reception, { userId: r.id, tenantId: g.tenantId });
    const audit = new AuditService(p);
    const flags = (await buildKit(prisma, snapshotFor({ gates: { "clinic.insurance_v2": true } }))).flags;
    v2 = new WcInsuranceV2Service(p, audit, new WcInsuranceService(p, audit, flags), flags);
    const offFlags = (await buildKit(prisma, snapshotFor({ off: ["clinic.insurance_v2"] }))).flags;
    off = new WcInsuranceV2Service(p, audit, new WcInsuranceService(p, audit, offFlags), offFlags);
  });
  after(async () => {
    for (const w of [g, other]) await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("flag OFF refuses; the registry gives each payer one default plan, once; another organisation's payer is unknown", async () => {
    assert.equal(await code(off.registry(g.tenantId)), "FEATURE_DISABLED");
    assert.equal(await prisma.payerPlan.count({ where: { tenantId: g.tenantId } }), 0, "nothing is created while OFF");
    const r1 = await v2.registry(g.tenantId);
    const acme = r1.payers.find((x) => x.id === payerId)!;
    assert.deepEqual(acme.plans.map((x) => [x.planRef, x.coverageBps, x.isDefault]), [["DEFAULT", 10000, true]]);
    await v2.registry(g.tenantId);
    assert.equal(await prisma.payerPlan.count({ where: { payerCompanyId: payerId } }), 1, "idempotent");
    assert.equal(await code(v2.createPlan(g.tenantId, g.admin.jwt, otherPayer, { planRef: "X", nameEn: "X", coverageBps: 1 })), "PAYER_NOT_FOUND");
  });

  it("plans: manager only, validated, unique code per payer", async () => {
    assert.equal(await code(v2.createPlan(g.tenantId, reception, payerId, { planRef: "GOLD", nameEn: "Gold", coverageBps: 8000 })), "INSURANCE_MANAGER_REQUIRED");
    assert.equal(await code(v2.createPlan(g.tenantId, g.admin.jwt, payerId, { planRef: "GOLD", nameEn: "Gold", coverageBps: 12000 })), "PLAN_COVERAGE_INVALID");
    assert.equal(await code(v2.createPlan(g.tenantId, g.admin.jwt, payerId, { planRef: "DEFAULT", nameEn: "x", coverageBps: 1 })), "PLAN_REF_INVALID");
    assert.equal(await code(v2.createPlan(g.tenantId, g.admin.jwt, payerId, { planRef: "GOLD", nameEn: "Gold", coverageBps: 8000, excludedServices: ["nope"] })), "SERVICE_NOT_FOUND");
    const gold = await v2.createPlan(g.tenantId, g.admin.jwt, payerId, { planRef: "gold", nameEn: "Gold", coverageBps: 8000, copayMinor: 5000, excludedServices: [item2], preauthRequired: [itemId] });
    assert.equal(gold.planRef, "GOLD");
    assert.equal(await code(v2.createPlan(g.tenantId, g.admin.jwt, payerId, { planRef: "GOLD", nameEn: "Gold 2", coverageBps: 1 })), "PLAN_REF_TAKEN");
  });

  it("estimate: plan price before payer price, contract copay on a payer price, exclusions, pre-authorisation, no answer means the patient pays all", async () => {
    const plans = (await v2.registry(g.tenantId)).payers.find((x) => x.id === payerId)!.plans;
    const def = plans.find((x) => x.planRef === "DEFAULT")!, gold = plans.find((x) => x.planRef === "GOLD")!;
    const noAnswer = await v2.estimate(g.tenantId, { patientId: g.patient.id, planId: def.id, catalogItemId: itemId });
    assert.deepEqual([noAnswer.reason, noAnswer.share], ["ELIGIBILITY_NOT_USABLE", { payerMinor: 0, patientMinor: 100000 }]);
    await prisma.patientInsuranceMembership.create({ data: { tenantId: g.tenantId, patientId: g.patient.id, payerCompanyId: payerId, planRef: "GOLD", memberNumber: "M-1001", isPrimary: true, createdById: g.admin.row.id } });
    await v2.checkCoverage(g.tenantId, reception, g.patient.id, { mode: "MANUAL", manual: { status: "ELIGIBLE" } });
    const viaPayer = await v2.estimate(g.tenantId, { patientId: g.patient.id, planId: def.id, catalogItemId: itemId });
    assert.deepEqual([viaPayer.priceSource, viaPayer.share], ["PAYER", { payerMinor: 90000, patientMinor: 10000 }], "default plan 100%, capped by the contract's 10% copay");
    await v2.setPlanPrice(g.tenantId, g.admin.jwt, gold.id, { catalogItemId: itemId, amountMinor: 80000, effectiveFrom: "2026-01-01" });
    const viaPlan = await v2.estimate(g.tenantId, { patientId: g.patient.id, planId: gold.id, catalogItemId: itemId });
    assert.equal(viaPlan.priceSource, "PLAN");
    assert.equal(viaPlan.preauthRequired, true);
    assert.equal(viaPlan.share!.payerMinor + viaPlan.share!.patientMinor, 80000, "parts sum exactly");
    assert.equal(viaPlan.share!.payerMinor, Math.floor((80000 - 5000) * 0.8), "Gold: copay 50.00, then 80%");
    await prisma.contractServicePrice.create({ data: { tenantId: g.tenantId, payerCompanyId: payerId, catalogItemId: item2, amount: new Prisma.Decimal("3000"), currency: "EGP", effectiveFrom: new Date("2026-01-01") } });
    const excluded = await v2.estimate(g.tenantId, { patientId: g.patient.id, planId: gold.id, catalogItemId: item2 });
    assert.deepEqual(excluded.share, { payerMinor: 0, patientMinor: 300000, limitedBy: "EXCLUDED" });
  });

  it("coverage at check-in: no card, card not valid, MOCK by member number with the card's plan, REAL refused, receptionists may check", async () => {
    const w2 = await prisma.patient.create({ data: { tenantId: g.tenantId, mrn: `MRN-C-${suffix}`, firstNameEn: "Cov", lastNameEn: "Erage", gender: "F", phone: `+2012${suffix}` } });
    assert.equal((await v2.coverage(g.tenantId, w2.id)).state, "NO_INSURANCE");
    assert.equal(await code(v2.checkCoverage(g.tenantId, reception, w2.id, { mode: "MOCK" })), "NO_INSURANCE_CARD");
    const card = await prisma.patientInsuranceMembership.create({ data: { tenantId: g.tenantId, patientId: w2.id, payerCompanyId: payerId, planRef: "GOLD", memberNumber: "M-2005", isPrimary: true, createdById: g.admin.row.id, validUntil: new Date("2020-01-01") } });
    assert.equal((await v2.coverage(g.tenantId, w2.id)).state, "CARD_NOT_VALID");
    await prisma.patientInsuranceMembership.update({ where: { id: card.id }, data: { validUntil: null } });
    assert.equal((await v2.coverage(g.tenantId, w2.id)).state, "NEEDS_CHECK");
    assert.equal(await code(v2.checkCoverage(g.tenantId, reception, w2.id, { mode: "REAL" })), "REAL_PAYER_DISABLED");
    const partial = await v2.checkCoverage(g.tenantId, reception, w2.id, { mode: "MOCK" });
    assert.deepEqual([partial.state, partial.eligibility?.coveragePercent, partial.eligibility?.mode], ["PARTIAL", 50, "MOCK"], "member ending 5 is PARTIAL (50%)");
    await prisma.patientInsuranceMembership.update({ where: { id: card.id }, data: { memberNumber: "M-2001" } });
    const ok = await v2.checkCoverage(g.tenantId, reception, w2.id, { mode: "MOCK" });
    assert.deepEqual([ok.state, ok.eligibility?.coveragePercent], ["ELIGIBLE", 80], "the MOCK answer uses the Gold plan's 80%");
  });

  it("denial queue: rejected lines only, coded and moved without changing the claim line, ageing buckets, closing needs a code", async () => {
    const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: g.clinicId } });
    const batch = await prisma.claimBatch.create({ data: { tenantId: g.tenantId, payerCompanyId: payerId, periodFrom: new Date("2026-11-01"), periodTo: new Date("2026-11-30"), status: "SUBMITTED", currency: "EGP" } });
    const mk = async (n: number, data: Partial<Prisma.ClaimLineUncheckedCreateInput>) => {
      const inv = await prisma.invoice.create({ data: { tenantId: g.tenantId, clinicId: g.clinicId, patientId: g.patient.id, invoiceNumber: `V2-${suffix}-${n}`, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "x", clinicNameEn: clinic.nameEn, clinicNameAr: clinic.nameAr, clinicAddressEn: "a", clinicAddressAr: "a", clinicPhone: "1", clinicEmail: "e@x.test", clinicLicenseNumber: "L", lines: { create: [{ purpose: "Consultation", amountPaid: 100 }] } } });
      return prisma.claimLine.create({ data: { tenantId: g.tenantId, batchId: batch.id, invoiceId: inv.id, patientId: g.patient.id, externalRef: inv.invoiceNumber, amountClaimed: new Prisma.Decimal("100"), ...data } as Prisma.ClaimLineUncheckedCreateInput });
    };
    const fresh = await mk(1, { status: "REJECTED", rejectionReason: "Card expired" });
    const old = await mk(2, { status: "REJECTED", rejectionReason: "No preauth" });
    await prisma.$executeRaw`UPDATE "ClaimLine" SET "updatedAt" = now() - interval '75 days' WHERE id = ${old.id}`;
    const accepted = await mk(3, { status: "ACCEPTED", amountApproved: new Prisma.Decimal("100") });
    assert.equal(await code(v2.denialQueue(g.tenantId, reception, {})), "INSURANCE_MANAGER_REQUIRED");
    let q = await v2.denialQueue(g.tenantId, g.admin.jwt, {});
    assert.deepEqual(q.items.map((i) => [i.externalRef, i.status, i.bucket, i.payerReason]).sort(), [[old.externalRef, "OPEN", "61_90", "No preauth"], [fresh.externalRef, "OPEN", "0_30", "Card expired"]].sort());
    assert.deepEqual([q.uncoded, q.openByAge["0_30"].count, q.openByAge["61_90"].amountMinor], [2, 1, 10000]);
    assert.equal(await code(v2.workDenial(g.tenantId, g.admin.jwt, accepted.id, { reasonCode: "OTHER" })), "NOT_A_DENIAL");
    assert.equal(await code(v2.workDenial(g.tenantId, g.admin.jwt, old.id, { reasonCode: "BAD" })), "DENIAL_CODE_INVALID");
    assert.equal(await code(v2.workDenial(g.tenantId, g.admin.jwt, old.id, { status: "WRITTEN_OFF" })), "DENIAL_CODE_REQUIRED");
    const before = await prisma.claimLine.findUniqueOrThrow({ where: { id: old.id } });
    await v2.workDenial(g.tenantId, g.admin.jwt, old.id, { reasonCode: "PREAUTH_MISSING", status: "APPEALED", note: "Appeal letter sent", assignedToUserId: reception.userId });
    q = await v2.denialQueue(g.tenantId, g.admin.jwt, { status: "APPEALED" });
    assert.deepEqual(q.items.map((i) => [i.claimLineId, i.reasonCode, i.note, i.assignedToUserId]), [[old.id, "PREAUTH_MISSING", "Appeal letter sent", reception.userId]]);
    assert.deepEqual(await prisma.claimLine.findUniqueOrThrow({ where: { id: old.id } }), before, "the claim line itself is not changed");
    assert.equal(await code(v2.workDenial(other.tenantId, other.admin.jwt, old.id, { status: "CLOSED" })), 404, "another organisation cannot see it");
  });

  it("annual limit: the payer share is capped at the plan's yearly benefit less what this payer already approved for the patient this year", async () => {
    const plan = await v2.createPlan(g.tenantId, g.admin.jwt, payerId, { planRef: "CAP", nameEn: "Capped", coverageBps: 10000, annualLimitMinor: 100000 });
    const p2 = await prisma.patient.create({ data: { tenantId: g.tenantId, mrn: `MRN-L-${suffix}`, firstNameEn: "Lim", lastNameEn: "It", gender: "F", phone: `+2013${suffix}` } });
    await prisma.patientInsuranceMembership.create({ data: { tenantId: g.tenantId, patientId: p2.id, payerCompanyId: payerId, planRef: "CAP", memberNumber: "L-1", isPrimary: true, createdById: g.admin.row.id } });
    await v2.checkCoverage(g.tenantId, reception, p2.id, { mode: "MANUAL", manual: { status: "ELIGIBLE" } });
    await v2.setPlanPrice(g.tenantId, g.admin.jwt, plan.id, { catalogItemId: itemId, amountMinor: 80000, effectiveFrom: "2026-01-01" });
    type Limited = { on: string; share?: unknown; annualLimit?: { year: string; limitMinor: number; usedMinor: number; remainingMinor: number } };
    const before = (await v2.estimate(g.tenantId, { patientId: p2.id, planId: plan.id, catalogItemId: itemId })) as Limited;
    assert.deepEqual([before.share, before.annualLimit?.remainingMinor], [{ payerMinor: 80000, patientMinor: 0 }, 100000], "nothing used yet: fully covered");
    const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: g.clinicId } });
    const batch = await prisma.claimBatch.create({ data: { tenantId: g.tenantId, payerCompanyId: payerId, periodFrom: new Date(), periodTo: new Date(), status: "SUBMITTED", currency: "EGP" } });
    const inv = await prisma.invoice.create({ data: { tenantId: g.tenantId, clinicId: g.clinicId, patientId: p2.id, invoiceNumber: `LIM-${suffix}`, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "x", clinicNameEn: clinic.nameEn, clinicNameAr: clinic.nameAr, clinicAddressEn: "a", clinicAddressAr: "a", clinicPhone: "1", clinicEmail: "e@x.test", clinicLicenseNumber: "L", lines: { create: [{ purpose: "Visit", amountPaid: 900 }] } } });
    await prisma.claimLine.create({ data: { tenantId: g.tenantId, batchId: batch.id, invoiceId: inv.id, patientId: p2.id, externalRef: inv.invoiceNumber, amountClaimed: new Prisma.Decimal("900"), amountApproved: new Prisma.Decimal("900"), status: "ACCEPTED" } });
    const after = (await v2.estimate(g.tenantId, { patientId: p2.id, planId: plan.id, catalogItemId: itemId })) as Limited;
    assert.deepEqual(after.annualLimit, { year: after.on.slice(0, 4), limitMinor: 100000, usedMinor: 90000, remainingMinor: 10000 });
    assert.deepEqual(after.share, { payerMinor: 10000, patientMinor: 70000, limitedBy: "ANNUAL_LIMIT" });
    const noLimit: Limited = await v2.estimate(g.tenantId, { patientId: p2.id, planId: (await v2.registry(g.tenantId)).payers.find((x) => x.id === payerId)!.plans.find((x) => x.planRef === "DEFAULT")!.id, catalogItemId: itemId });
    assert.equal(noLimit.annualLimit, undefined, "a plan without a limit is unchanged");
  });
});
