import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { BillingInterval, PriceUnit, UserRole } from "@prisma/client";
import { BillingService } from "../billing/billing.service";
import type { JwtUser } from "../auth/jwt-user";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { PlansService } from "./plans.service";
import { approvalFromSignedBody } from "./price-approval";
import { PriceIndexationService } from "./price-indexation.service";

/**
 * E24 Pricing: PARITY test that pins how the Clinic approves and records prices today (no behaviour is changed). There is no E24 engine contract
 * in `platform/engines`, so the reference is the approval rule the Clinic itself states: a price published by the Kiorly admin needs a maker-checker
 * record (proposal and proposer, proposer is never the approver) and the record is written to the audit row.
 *
 * Divergences found and recorded here, so a change in either direction has to be decided on purpose:
 *  G1 the Clinic web platform-super-admin path (source CLINIC_PLATFORM) publishes a plan price with NO maker-checker record;
 *  G2 the service-catalog price of a clinic (BillingService.createCatalogItem) is created by one actor, no approval, and writes no audit row.
 */
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const plans = new PlansService(p, new PriceIndexationService(p, new OutboxEventService(p)));
const billing = new BillingService(p);
const stamp = Date.now();
const cohortKey = `e24-${stamp}`;

describe("E24 price approval parity", () => {
  let planId: string; let marketId: string; let tenantId: string;
  before(async () => {
    await prisma.$connect();
    const price = await prisma.planPrice.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    planId = price.planId; marketId = price.marketId;
    tenantId = (await prisma.tenant.create({ data: { name: `E24 ${stamp}`, deploymentCell: "frankfurt", marketId } })).id;
  });
  after(async () => { await prisma.$disconnect(); });
  const body = (amount: string) => ({ marketId, currency: "EGP", interval: BillingInterval.MONTHLY, unit: PriceUnit.PER_TENANT, amount, cohortKey });
  const audit = (resourceId: string) => prisma.auditLog.findFirstOrThrow({ where: { action: "plan.price.published", resourceId } });

  it("Kiorly admin: the approval record is mandatory and the proposer cannot approve", () => {
    assert.throws(() => approvalFromSignedBody(undefined, "kiorly-admin:ops1"), /A price is published only from an approved proposal/);
    assert.throws(() => approvalFromSignedBody({ proposalId: "kpp_1", proposedBy: "ops1" }, "kiorly-admin:ops1"), /cannot approve/);
  });

  it("Kiorly admin: a published price writes proposal and proposer to the audit row; a preview writes no price", async () => {
    const approval = approvalFromSignedBody({ proposalId: "kpp_e24", proposedBy: "ops_maker" }, "kiorly-admin:ops_checker");
    const before = await prisma.planPrice.count({ where: { cohortKey } });
    await plans.createPlanPriceAs({ userId: null, source: "KIORLY_ADMIN", ref: "kiorly-admin:ops_checker", approval }, planId, { ...body("111.00"), preview: true });
    assert.equal(await prisma.planPrice.count({ where: { cohortKey } }), before, "preview must not publish");
    const created = (await plans.createPlanPriceAs({ userId: null, source: "KIORLY_ADMIN", ref: "kiorly-admin:ops_checker", approval }, planId, body("111.00"))) as { id: string };
    const meta = (await audit(created.id)).metadata as Record<string, unknown>;
    assert.equal(meta.actorSource, "KIORLY_ADMIN");
    assert.equal(meta.approvalProposalId, "kpp_e24");
    assert.equal(meta.proposedBy, "ops_maker");
  });

  it("G1 (divergence): the Clinic platform path publishes without any approval record", async () => {
    const platformUser = { userId: (await prisma.user.findFirstOrThrow({ where: { role: UserRole.PLATFORM_SUPER_ADMIN } })).id, role: UserRole.PLATFORM_SUPER_ADMIN, email: "ops@kiorly.test", tenantId: null } as unknown as JwtUser;
    const created = (await plans.createPlanPrice(platformUser, planId, body("222.00"))) as { id: string };
    const meta = (await audit(created.id)).metadata as Record<string, unknown>;
    assert.equal(meta.actorSource, "CLINIC_PLATFORM");
    assert.equal(meta.approvalProposalId, undefined, "no maker-checker on this path today");
  });

  it("clinic roles cannot publish plan prices", async () => {
    const admin = { userId: "x", role: UserRole.GROUP_ADMIN, email: "a@b.c", tenantId } as unknown as JwtUser;
    await assert.rejects(() => plans.createPlanPrice(admin, planId, body("333.00")));
  });

  it("G2 (divergence): a clinic service price is created by one admin with no approval and no audit row; other roles are refused", async () => {
    const admin = { userId: "x", role: UserRole.GROUP_ADMIN, email: "a@b.c", tenantId } as unknown as JwtUser;
    const physician = { ...admin, role: UserRole.PHYSICIAN } as JwtUser;
    await assert.rejects(() => billing.createCatalogItem(tenantId, physician, { code: "E24A", nameEn: "x", amount: 10 }), BadRequestException);
    const item = await billing.createCatalogItem(tenantId, admin, { code: "e24b", nameEn: "Consult", amount: 150 });
    const price = await billing.resolvePrice(tenantId, item.id, new Date());
    assert.deepEqual({ amount: price.amount, source: price.source }, { amount: 150, source: "LIST" });
    assert.equal(await prisma.auditLog.count({ where: { tenantId, resourceId: item.id } }), 0);
  });

  it("price resolution: a payer contract price wins over the list price, another tenant's item is invisible", async () => {
    const admin = { userId: "x", role: UserRole.GROUP_ADMIN, email: "a@b.c", tenantId } as unknown as JwtUser;
    const item = await billing.createCatalogItem(tenantId, admin, { code: "e24c", nameEn: "Scan", amount: 400 });
    const payer = await prisma.payerCompany.create({ data: { tenantId, nameEn: "Payer E24" } });
    await prisma.contractServicePrice.create({ data: { tenantId, payerCompanyId: payer.id, catalogItemId: item.id, effectiveFrom: new Date("2020-01-01"), amount: 300 } });
    assert.deepEqual((({ amount, source }) => ({ amount, source }))(await billing.resolvePrice(tenantId, item.id, new Date(), payer.id)), { amount: 300, source: "CONTRACT" });
    const other = (await prisma.tenant.create({ data: { name: `E24 other ${stamp}`, deploymentCell: "frankfurt", marketId } })).id;
    await assert.rejects(() => billing.resolvePrice(other, item.id, new Date()), /No price effective/);
  });
});
