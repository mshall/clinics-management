import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  BillingInterval,
  PlanKey,
  PriceUnit,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { ensurePlanCatalog } from "../../prisma/plan-catalog-seed";
import { PlansService } from "./plans.service";
import { PriceIndexationService } from "./price-indexation.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { PrismaService } from "../prisma/prisma.service";
import { createPrismaClient } from "../prisma/create-prisma-client";

const prisma = createPrismaClient();
const plansService = new PlansService(
  prisma as unknown as PrismaService,
  new PriceIndexationService(
    prisma as unknown as PrismaService,
    new OutboxEventService(prisma as unknown as PrismaService),
  ),
);

describe("PL-01 plan catalog", () => {
  before(async () => {
    await prisma.$connect();
    await ensurePlanCatalog(prisma);
  });
  after(async () => {
    await prisma.$disconnect();
  });

  it("seed creates the 4 Clinic plans (+ 3 non-public Nurse edition plans) and EG Solo/Team/Center prices", async () => {
    const count = await prisma.plan.count();
    assert.equal(count, 7);
    assert.equal(await prisma.plan.count({ where: { isPublic: true } }), 4, "Solo/Team/Center/Enterprise quote are public; Nurse stays private");
    assert.equal(await prisma.plan.count({ where: { key: { in: [PlanKey.NURSE_LITE, PlanKey.NURSE_PRO, PlanKey.NURSE_AGENCY] }, isPublic: true } }), 0, "Nurse plans are never in the public Clinic catalogue");
    assert.equal(await prisma.planPrice.count({ where: { plan: { key: PlanKey.NURSE_LITE } } }), 0, "Nurse Lite stays unpriced");
    assert.ok((await prisma.planPrice.count({ where: { plan: { key: { in: [PlanKey.NURSE_PRO, PlanKey.NURSE_AGENCY] } } } })) >= 2, "Agency/Agency Plus pilot PlanPrice rows");

    const eg = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    const pro = await prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.PRO } });
    const clinic = await prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.CLINIC } });

    const proMonthly = await prisma.planPrice.findFirst({
      where: {
        planId: pro.id,
        marketId: eg.id,
        interval: BillingInterval.MONTHLY,
        unit: PriceUnit.PER_TENANT,
        cohortKey: null,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      orderBy: { priceVersion: "desc" },
    });
    assert.ok(proMonthly);
    assert.equal(proMonthly.amount.toString(), "1599");
    assert.equal(proMonthly.includedClinicians, 5);

    const proAnnual = await prisma.planPrice.findFirst({
      where: {
        planId: pro.id,
        marketId: eg.id,
        interval: BillingInterval.ANNUAL,
        unit: PriceUnit.PER_TENANT,
        cohortKey: null,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      orderBy: { priceVersion: "desc" },
    });
    assert.ok(proAnnual);
    assert.equal(proAnnual.amount.toString(), "15990");

    const clinicMonthly = await prisma.planPrice.findFirst({
      where: {
        planId: clinic.id,
        marketId: eg.id,
        interval: BillingInterval.MONTHLY,
        unit: PriceUnit.PER_TENANT,
        cohortKey: null,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      orderBy: { priceVersion: "desc" },
    });
    assert.ok(clinicMonthly);
    assert.equal(clinicMonthly.amount.toString(), "2999");
    assert.equal(clinicMonthly.includedClinicians, 10);
  });

  it("a published price cannot be rewritten in place; it can only be closed", async () => {
    const row = await prisma.planPrice.findFirstOrThrow({ where: { cohortKey: null } });
    await assert.rejects(prisma.planPrice.update({ where: { id: row.id }, data: { amount: new Prisma.Decimal("1") } }), /PLAN_PRICE_IMMUTABLE/);
    await assert.rejects(prisma.planPrice.update({ where: { id: row.id }, data: { validFrom: new Date("2020-01-01T00:00:00Z") } }), /PLAN_PRICE_IMMUTABLE/);
    const closed = await prisma.planPrice.update({ where: { id: row.id }, data: { validTo: row.validTo ?? new Date("2099-01-01T00:00:00Z") } });
    assert.equal(String(closed.amount), String(row.amount));
    await prisma.planPrice.update({ where: { id: row.id }, data: { validTo: row.validTo } });
  });

  it("new price version does not change existing subscription amounts", async () => {
    const eg = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    const pro = await prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.PRO } });
    const v1 = await prisma.planPrice.findFirstOrThrow({
      where: {
        planId: pro.id,
        marketId: eg.id,
        interval: BillingInterval.MONTHLY,
        unit: PriceUnit.PER_TENANT,
        cohortKey: null,
      },
    });

    const tenant = await prisma.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const periodEnd = new Date(Date.now() + 30 * 86_400_000);
    const subBase = {
      planId: pro.id,
      planPriceId: v1.id,
      status: "ACTIVE" as const,
      interval: BillingInterval.MONTHLY,
      clinicianSeats: 1,
      currentPeriodStart: new Date(),
      currentPeriodEnd: periodEnd,
      activatedAt: new Date(),
    };
    await prisma.subscription.upsert({
      where: { tenantId: tenant.id },
      create: { tenantId: tenant.id, ...subBase },
      update: subBase,
    });

    const validFrom = new Date("2027-01-01T00:00:00Z");
    await prisma.$transaction(async (tx) => {
      await tx.planPrice.update({
        where: { id: v1.id },
        data: { validTo: validFrom },
      });
      await tx.planPrice.create({
        data: {
          planId: pro.id,
          marketId: eg.id,
          currency: "EGP",
          interval: BillingInterval.MONTHLY,
          unit: PriceUnit.PER_TENANT,
          amount: new Prisma.Decimal("1799"),
          includedClinicians: 5,
          priceVersion: (v1.priceVersion ?? 1) + 1,
          validFrom,
        },
      });
    });

    const sub = await prisma.subscription.findUniqueOrThrow({
      where: { tenantId: tenant.id },
      include: { planPrice: true },
    });
    assert.equal(sub.planPriceId, v1.id);
    assert.ok(sub.planPrice);
    assert.equal(sub.planPrice!.amount.toString(), "1599");
    assert.equal(sub.planPrice!.unit, PriceUnit.PER_TENANT);
  });

  it("public catalog returns EN and AR names and headline entitlements", async () => {
    const body = await plansService.listPublicPlans("EG");
    const pro = body.plans.find((p) => p.key === "PRO");
    assert.ok(pro);
    assert.ok(pro.nameEn.length > 0);
    assert.ok(pro.nameAr.length > 0);
    assert.ok(pro.entitlements.some((e) => e.key === "max_clinicians"));
    assert.equal(body.market.code, "EG");
  });
});