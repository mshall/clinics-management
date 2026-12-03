/**
 * E33 Subscription (Phase 0 estimate-engine test pass): dunning under repeated and parallel runs, real Postgres, real services, fresh tenants.
 * Properties: 8 parallel dunning runs for one overdue tenant produce one lapse (one status change event, no duplicate reminders); payment reconciliation
 * run in parallel reactivates once; a run for tenant A never touches tenant B's subscription.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BillingInterval, KiorlyInvoiceStatus, KiorlyLineType, PlanKey, SubscriptionStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { LegalAcceptanceService } from "../legal/legal-acceptance.service";
import { MarketplaceListingService } from "../marketplace/marketplace-listing.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { BillingSeatService } from "./billing-seat.service";
import { DunningService } from "./dunning.service";
import { SubscriptionRenewalService } from "./subscription-renewal.service";
import { SubscriptionService } from "./subscription.service";

const prisma = createPrismaClient();
const svc = prisma as unknown as PrismaService;
const legal = new LegalAcceptanceService(svc, new AuditService(svc));
const seats = new BillingSeatService(svc);
const subs = new SubscriptionService(svc, legal, seats);
const listings = new MarketplaceListingService(svc, new OutboxEventService(svc));
const renewal = new SubscriptionRenewalService(svc, subs, seats, listings, legal);
const dunning = new DunningService(svc, subs, listings, renewal);
const suffix = `e33-${Date.now()}`;
const DAY = 86_400_000;

describe("E33 dunning is idempotent and tenant-scoped", () => {
  const tenants: string[] = [];
  let marketId = "", prevFd: unknown;
  before(async () => {
    await prisma.$connect();
    const m = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    marketId = m.id; prevFd = JSON.parse(JSON.stringify(m.featureDefaults ?? {}));
    const fd = JSON.parse(JSON.stringify(m.featureDefaults ?? {})) as Record<string, any>;
    fd.kiorlyBilling = { ...(fd.kiorlyBilling ?? {}), subscription: { lapseAction: "READ_ONLY_SUSPEND" } };
    await prisma.market.update({ where: { id: marketId }, data: { featureDefaults: fd } });
  });
  after(async () => {
    await prisma.market.update({ where: { id: marketId }, data: { featureDefaults: prevFd as never } }).catch(() => undefined);
    for (const id of tenants) {
      await prisma.outboxEvent.deleteMany({ where: { tenantId: id } }).catch(() => undefined);
      await prisma.kiorlyInvoice.deleteMany({ where: { tenantId: id } }).catch(() => undefined);
      await prisma.subscription.deleteMany({ where: { tenantId: id } }).catch(() => undefined);
      await prisma.auditLog.deleteMany({ where: { tenantId: id } }).catch(() => undefined);
      await prisma.tenant.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  async function overdueTenant(tag: string, overdueDays = 15) {
    const plan = await prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.PRO } });
    const t = await prisma.tenant.create({ data: { name: `E33 ${tag} ${suffix}`, nameAr: `E33 ${tag}`, baseCurrency: "EGP", marketId, deploymentCell: "frankfurt" } });
    tenants.push(t.id);
    await prisma.subscription.create({ data: { tenantId: t.id, planId: plan.id, status: SubscriptionStatus.ACTIVE, interval: BillingInterval.MONTHLY, clinicianSeats: 1, currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * DAY) } });
    const dueAt = new Date(Date.now() - overdueDays * DAY);
    await prisma.kiorlyInvoice.create({ data: { tenantId: t.id, number: `INV-${suffix}-${tag}`, periodKey: `p-${suffix}-${tag}`, periodStart: new Date(dueAt.getTime() - 30 * DAY), periodEnd: new Date(dueAt.getTime() - DAY), currency: "EGP", status: KiorlyInvoiceStatus.ISSUED, dueAt, issuedAt: new Date(dueAt.getTime() - 7 * DAY), total: 999, subtotal: 999, tax: 0, amountPaid: 0, lines: { create: { type: KiorlyLineType.SUBSCRIPTION, descEn: "Pro", descAr: "برو", quantity: 1, unitAmount: 999, amount: 999 } } } });
    return t.id;
  }
  const status = (id: string) => prisma.subscription.findUniqueOrThrow({ where: { tenantId: id } }).then((s) => s.status);
  const events = (id: string) => prisma.subscriptionEvent.count({ where: { subscription: { tenantId: id } } });

  it("8 parallel dunning runs lapse the tenant once; a second wave changes nothing", async () => {
    const a = await overdueTenant("a");
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => dunning.runForTenant(a, new Date())));
    assert.equal(results.filter((r) => r.status === "rejected").length, 0, results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason?.message).slice(0, 100)).join(" | "));
    assert.equal(await status(a), SubscriptionStatus.READ_ONLY);
    const e1 = await events(a), o1 = await prisma.outboxEvent.count({ where: { tenantId: a } });
    await Promise.all(Array.from({ length: 4 }, () => dunning.runForTenant(a, new Date())));
    assert.equal(await events(a), e1, "second wave wrote more subscription events");
    assert.equal(await prisma.outboxEvent.count({ where: { tenantId: a } }), o1, "second wave queued more outbox events");
  });

  it("deterministic CI race (run 47158917137): a run that read ACTIVE while another moved the tenant to GRACE continues from GRACE, never GRACE -> PAST_DUE", async () => {
    const a = await overdueTenant("stale");
    await prisma.subscription.update({ where: { tenantId: a }, data: { status: SubscriptionStatus.GRACE } });
    const before = await events(a);
    // the stale run's view: it read ACTIVE and wants READ_ONLY (ACTIVE -> PAST_DUE -> GRACE -> READ_ONLY)
    await (dunning as unknown as { applyDunningStatusSteps: (t: string, f: SubscriptionStatus, to: SubscriptionStatus) => Promise<void> }).applyDunningStatusSteps(a, SubscriptionStatus.ACTIVE, SubscriptionStatus.READ_ONLY);
    assert.equal(await status(a), SubscriptionStatus.READ_ONLY);
    assert.equal(await events(a), before + 1, "exactly one status change (GRACE -> READ_ONLY)");
  });

  it("payment reconciliation run in parallel reactivates once and stays ACTIVE", async () => {
    const a = await overdueTenant("pay");
    await dunning.runForTenant(a, new Date());
    assert.equal(await status(a), SubscriptionStatus.READ_ONLY);
    await prisma.kiorlyInvoice.updateMany({ where: { tenantId: a }, data: { status: KiorlyInvoiceStatus.PAID, amountPaid: 999, paidAt: new Date() } });
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => dunning.reconcileAfterPayment(a)));
    assert.equal(r.filter((x) => x.status === "rejected").length, 0);
    assert.equal(await status(a), SubscriptionStatus.ACTIVE);
  });

  it("a run for tenant A never changes tenant B", async () => {
    const [a, b] = [await overdueTenant("iso-a"), await overdueTenant("iso-b")];
    await dunning.runForTenant(a, new Date());
    assert.equal(await status(a), SubscriptionStatus.READ_ONLY);
    assert.equal(await status(b), SubscriptionStatus.ACTIVE);
    assert.equal(await events(b), 0);
  });
});
