/**
 * WS5 (Kiorly Pay programme): the Clinic on the Kiorly Pay gateway behind clinic.kiorly_pay_gateway (OFF by default). Real Postgres, the real services,
 * the offline product API (MockKiorlyPayApi) which emits callbacks signed exactly like Kiorly Pay. Proves:
 *  - SaaS model C: flag off keeps the legacy provider; flag on creates a kiorly_pay payment that only a SIGNED SUCCEEDED callback confirms, once;
 *    unsigned, wrong-organisation, UNKNOWN/PROCESSING and the generic provider route change nothing; refunds settle only by their signed callback.
 *  - Standalone model A: an invoice pay link gets an intent; the signed SUCCEEDED callback records the clinic payment exactly once, also under
 *    parallel redelivery; amount mismatch goes to the finance review queue; legacy links are untouched.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BillingInterval, KiorlyLineType, KiorlyPaymentStatus, PlanKey, Prisma, SubscriptionStatus, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { BillingService } from "../billing/billing.service";
import { PayCollectionsService } from "../billing/pay/pay-collections.service";
import { CreditWalletService } from "../credits/credit-wallet.service";
import type { DunningService } from "../subscriptions/dunning.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { KiorlyInvoicesService } from "./kiorly-invoices.service";
import { KiorlyPaymentMethodsService } from "./kiorly-payment-methods.service";
import { KIORLY_PAY_FLAG, KiorlyPaymentService } from "./kiorly-payment.service";
import { KiorlyPayGateway, kiorlyPayConfig, MockKiorlyPayApi, setKiorlyPayGatewayForTests } from "./payment-gateways/kiorly-pay.gateway";
import { PaymentGatewayRegistry } from "./payment-gateways/payment-gateway.registry";

const prisma = createPrismaClient();
const svc = prisma as unknown as PrismaService;
const gateway = new KiorlyPayGateway(kiorlyPayConfig({ NODE_ENV: "test" } as NodeJS.ProcessEnv));
setKiorlyPayGatewayForTests(gateway);
const api = gateway.api as MockKiorlyPayApi;
const flagOn = new Set<string>();
const flags = { isEnabled: async (tenantId: string, key: string) => key === KIORLY_PAY_FLAG && flagOn.has(tenantId) } as never;
const gateways = new PaymentGatewayRegistry();
const payments = new KiorlyPaymentService(svc, gateways, new KiorlyPaymentMethodsService(svc, gateways), { reconcileAfterPayment: async () => {} } as unknown as DunningService, { tryOnInvoiceFullyPaid: async () => {} } as never, flags);
const invoices = new KiorlyInvoicesService(svc, new CreditWalletService(svc), payments);
const collections = new PayCollectionsService(svc, new BillingService(svc), flags);
collections.onModuleInit();

const stamp = Date.now(); let seq = 0;
const intentEvent = (intentId: string, status: string, extra: Record<string, unknown> = {}, eventId?: string) => {
  const v = api.intents.get(intentId)!;
  return api.signedEvent("PaymentIntentStatusChanged", { intentId, status, sequence: ++seq, merchantRef: { product: "CLINIC", ...v.merchantRef }, subject: v.subject, amountMinor: v.amount.amountMinor, currency: v.amount.currency, ...extra }, eventId);
};

describe("WS5 Clinic on the Kiorly Pay gateway", () => {
  const tenants: string[] = [];
  before(async () => { await prisma.$connect(); });
  after(async () => {
    for (const id of tenants) await prisma.tenant.delete({ where: { id } }).catch(() => undefined);
    setKiorlyPayGatewayForTests(null);
    await prisma.$disconnect();
  });

  async function saasInvoice(tag: string) {
    const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.LITE } });
    const tenant = await prisma.tenant.create({ data: { name: `WS5 ${tag} ${stamp}`, nameAr: "WS5", baseCurrency: "EGP", marketId: market.id, deploymentCell: "frankfurt" } });
    tenants.push(tenant.id);
    await prisma.subscription.create({ data: { tenantId: tenant.id, planId: plan.id, status: SubscriptionStatus.ACTIVE, interval: BillingInterval.MONTHLY, clinicianSeats: 1, currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
    const draft = await invoices.createDraft(tenant.id, { periodKey: `ws5-${tag}-${stamp}`, periodStart: new Date("2026-11-01T00:00:00Z"), periodEnd: new Date("2026-11-30T23:59:59Z"), currency: "EGP", lines: [{ type: KiorlyLineType.SUBSCRIPTION, descEn: "Pro", descAr: "برو", quantity: 1, unitAmount: 500, amount: 500 }] });
    await invoices.issue(tenant.id, draft.id);
    return { tenantId: tenant.id, invoiceId: draft.id };
  }

  describe("SaaS model C (Kiorly subscription invoices)", () => {
    it("flag OFF: hosted checkout keeps the legacy provider and creates no intent", async () => {
      const { tenantId, invoiceId } = await saasInvoice("off");
      const before = api.intents.size;
      const r = (await payments.payInvoice(tenantId, invoiceId, { method: "paymob" })) as { provider: string; providerRef?: string; paymentUrl?: string };
      assert.notEqual(r.provider, "kiorly_pay");
      assert.equal(api.intents.size, before);
    });

    it("flag ON: a kiorly_pay payment confirmed only by the signed SUCCEEDED callback, exactly once", async () => {
      const { tenantId, invoiceId } = await saasInvoice("on"); flagOn.add(tenantId);
      const r = (await payments.payInvoice(tenantId, invoiceId, { method: "paymob" })) as { provider: string; providerRef?: string; paymentUrl?: string };
      assert.equal(r.provider, "kiorly_pay"); assert.ok(r.paymentUrl);
      const intentId = r.providerRef!;
      assert.equal(api.intents.get(intentId)!.amount.amountMinor, 50000);
      assert.deepEqual(api.intents.get(intentId)!.subject, { type: "SAAS_INVOICE", id: invoiceId });
      assert.equal(api.intents.get(intentId)!.merchantRef?.orgId, gateway.cfg.saasOrgId, "model C: Kiorly is the merchant, the billed organisation is not");

      // the redirect return proves nothing; non-final states fulfil nothing
      for (const status of ["UNKNOWN", "PROCESSING", "AUTHORIZED", "REQUIRES_ACTION"]) {
        const ev = intentEvent(intentId, status);
        const out = await payments.handleKiorlyPayEvent(ev.body, ev.headers);
        assert.equal((out as { ignored?: boolean }).ignored, true, status);
      }
      assert.equal((await prisma.kiorlyPayment.findFirstOrThrow({ where: { providerRef: intentId } })).status, KiorlyPaymentStatus.PENDING);

      // unsigned or tampered: refused
      const good = intentEvent(intentId, "SUCCEEDED", {}, `evt_ws5_${stamp}_ok`);
      await assert.rejects(payments.handleKiorlyPayEvent(good.body, {}), /signature/i);
      await assert.rejects(payments.handleKiorlyPayEvent(good.body.replace("50000", "1"), good.headers), /signature/i);
      // the generic provider route never confirms a Kiorly Pay payment
      await assert.rejects(payments.handleWebhook("kiorly_pay", good.body, "x", JSON.parse(good.body)));

      const a = await payments.handleKiorlyPayEvent(good.body, good.headers);
      const b = await payments.handleKiorlyPayEvent(good.body, good.headers);
      assert.equal((a as { duplicate?: boolean }).duplicate, false);
      assert.equal((b as { duplicate?: boolean }).duplicate, true);
      const p = await prisma.kiorlyPayment.findFirstOrThrow({ where: { providerRef: intentId } });
      assert.equal(p.status, KiorlyPaymentStatus.SUCCEEDED);
      assert.equal(await prisma.kiorlyPayment.count({ where: { invoiceId, status: KiorlyPaymentStatus.SUCCEEDED } }), 1);
      assert.ok((await prisma.kiorlyInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).amountPaid.eq(500));

      // refund: requested at Kiorly Pay (pending), settled only by the signed refund callback, once
      const rf = await payments.refundPaymentInternal(p.id);
      assert.equal(rf.status, "PENDING");
      assert.equal((await prisma.kiorlyPayment.findUniqueOrThrow({ where: { id: p.id } })).status, KiorlyPaymentStatus.SUCCEEDED);
      const refundEv = api.signedEvent("PaymentRefundStatusChanged", { refundId: rf.refundRef, intentId, status: "SUCCEEDED", amountMinor: 50000, currency: "EGP", merchantRef: { product: "CLINIC", orgId: gateway.cfg.saasOrgId }, subject: { type: "SAAS_INVOICE", id: invoiceId } });
      await payments.handleKiorlyPayEvent(refundEv.body, refundEv.headers);
      await payments.handleKiorlyPayEvent(refundEv.body, refundEv.headers);
      assert.equal((await prisma.kiorlyPayment.findUniqueOrThrow({ where: { id: p.id } })).status, KiorlyPaymentStatus.REFUNDED);
      assert.ok((await prisma.kiorlyInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).amountPaid.eq(0));
    });

    it("FAILED fails the payment; a callback naming another organisation, or an unknown intent, changes nothing", async () => {
      const { tenantId, invoiceId } = await saasInvoice("fail"); flagOn.add(tenantId);
      const r = (await payments.payInvoice(tenantId, invoiceId, { method: "fawry" })) as { provider: string; providerRef?: string; referenceCode?: string; instructionsEn?: string; instructionsAr?: string; paymentUrl?: string };
      const intentId = r.providerRef!;
      // Fawry-style choice: a cash reference with bilingual instructions (what the billing page shows), no redirect
      assert.match(r.referenceCode ?? "", /^MOCK/); assert.ok(r.instructionsEn); assert.ok(r.instructionsAr); assert.equal(r.paymentUrl, undefined);
      const forged = intentEvent(intentId, "SUCCEEDED", { merchantRef: { product: "CLINIC", orgId: "some-other-org" } });
      assert.equal(((await payments.handleKiorlyPayEvent(forged.body, forged.headers)) as { reason?: string }).reason, "UNKNOWN_INTENT");
      const otherInvoice = intentEvent(intentId, "SUCCEEDED", { subject: { type: "SAAS_INVOICE", id: "another-invoice" } });
      assert.equal(((await payments.handleKiorlyPayEvent(otherInvoice.body, otherInvoice.headers)) as { reason?: string }).reason, "UNKNOWN_INTENT");
      const tenantAsMerchant = intentEvent(intentId, "SUCCEEDED", { merchantRef: { product: "CLINIC", orgId: tenantId } });
      assert.equal(((await payments.handleKiorlyPayEvent(tenantAsMerchant.body, tenantAsMerchant.headers)) as { reason?: string }).reason, "UNKNOWN_INTENT");
      const unknown = api.signedEvent("PaymentIntentStatusChanged", { intentId: "pi_not_ours", status: "SUCCEEDED", merchantRef: { orgId: tenantId }, subject: { type: "SAAS_INVOICE", id: invoiceId }, amountMinor: 50000, currency: "EGP" });
      assert.equal(((await payments.handleKiorlyPayEvent(unknown.body, unknown.headers)) as { reason?: string }).reason, "UNKNOWN_INTENT");
      assert.equal((await prisma.kiorlyPayment.findFirstOrThrow({ where: { providerRef: intentId } })).status, KiorlyPaymentStatus.PENDING);
      const failed = intentEvent(intentId, "FAILED");
      await payments.handleKiorlyPayEvent(failed.body, failed.headers);
      assert.equal((await prisma.kiorlyPayment.findFirstOrThrow({ where: { providerRef: intentId } })).status, KiorlyPaymentStatus.FAILED);
      assert.ok((await prisma.kiorlyInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).amountPaid.eq(0));
    });

    it("a legacy payment created before the flag stays with its own provider after the flag flips", async () => {
      const { tenantId, invoiceId } = await saasInvoice("legacy");
      const r = (await payments.payInvoice(tenantId, invoiceId, { method: "paymob" })) as { provider: string; providerRef?: string; paymentUrl?: string };
      flagOn.add(tenantId);
      const row = await prisma.kiorlyPayment.findFirstOrThrow({ where: { providerRef: r.providerRef! } });
      assert.equal(row.provider, r.provider);
      assert.notEqual(row.provider, "kiorly_pay");
    });
  });

  describe("Renewal auto-charge (saved method, merchant-initiated)", () => {
    const seedMethod = (tenantId: string, mitAllowed = true) => { const id = `pmt_${tenantId.slice(-8)}_${mitAllowed}`; api.savedMethods.set(id, { id, ownerRef: tenantId, methodFamily: "card", brand: "visa", last4: "4242", mitAllowed, status: "ACTIVE", createdAt: new Date().toISOString() }); return id; };

    it("flag ON with a Kiorly Pay saved method: one MIT charge, PENDING until the signed callback, never charged twice", async () => {
      const { tenantId, invoiceId } = await saasInvoice("renew"); flagOn.add(tenantId); seedMethod(tenantId);
      assert.equal(await payments.tryAutoChargeForInvoice(invoiceId), true);
      assert.equal(await payments.tryAutoChargeForInvoice(invoiceId), true, "a second run while in flight charges nothing");
      await prisma.kiorlyInvoice.update({ where: { id: invoiceId }, data: { nextAutoChargeAt: new Date(0) } });
      await payments.runAutoChargeRetries();
      const rows = await prisma.kiorlyPayment.findMany({ where: { invoiceId, provider: "kiorly_pay" } });
      assert.equal(rows.length, 1); assert.equal(rows[0]!.status, KiorlyPaymentStatus.PENDING);
      const intent = api.intents.get(rows[0]!.providerRef)!;
      assert.deepEqual(intent.subject, { type: "SAAS_INVOICE", id: invoiceId });
      const ev = intentEvent(intent.id, "SUCCEEDED");
      await payments.handleKiorlyPayEvent(ev.body, ev.headers);
      assert.equal((await prisma.kiorlyPayment.findUniqueOrThrow({ where: { id: rows[0]!.id } })).status, KiorlyPaymentStatus.SUCCEEDED);
      assert.ok((await prisma.kiorlyInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).amountPaid.eq(500));
      assert.equal(await payments.tryAutoChargeForInvoice(invoiceId), false, "paid: nothing more to charge");
    });

    it("dev trigger (POST /dev/inbox/billing/auto-charge) runs the same renewal path; it does not exist in production", async () => {
      const { DevInboxService } = await import("../dev-inbox/dev-inbox.service");
      const { DevInboxGuard } = await import("../dev-inbox/dev-inbox.guard");
      const dev = new DevInboxService(svc, {} as never, {} as never, payments, gateways, {} as never, {} as never);
      const { tenantId, invoiceId } = await saasInvoice("devtrigger"); flagOn.add(tenantId); seedMethod(tenantId);
      const r = await dev.runAutoCharge({ invoiceId });
      assert.equal(r.submitted, true);
      assert.deepEqual(r.payments!.map((x) => [x.provider, x.status]), [["kiorly_pay", KiorlyPaymentStatus.PENDING]]);
      assert.equal((await dev.runAutoCharge({ invoiceId })).payments!.length, 1, "a second trigger while in flight charges nothing");
      assert.equal(typeof (await dev.runAutoCharge({})).processed, "number");
      await assert.rejects(dev.runAutoCharge({ invoiceId: "no-such-invoice" }), /Invoice not found/);
      const prev = { env: process.env.NODE_ENV, on: process.env.DEV_INBOX_ENABLED };
      process.env.NODE_ENV = "production"; delete process.env.DEV_INBOX_ENABLED;
      try {
        const ctx = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }) } as never;
        assert.throws(() => new DevInboxGuard().canActivate(ctx), /Not Found/);
      } finally { process.env.NODE_ENV = prev.env; if (prev.on !== undefined) process.env.DEV_INBOX_ENABLED = prev.on; }
    });

    it("no Kiorly Pay saved method, or no MIT consent: Kiorly Pay charges nothing (the Clinic's pre-migration card path applies)", async () => {
      const a = await saasInvoice("nomethod"); flagOn.add(a.tenantId);
      assert.equal(await payments.tryAutoChargeForInvoice(a.invoiceId), false);
      const b = await saasInvoice("noconsent"); flagOn.add(b.tenantId); seedMethod(b.tenantId, false);
      assert.equal(await payments.tryAutoChargeForInvoice(b.invoiceId), false);
      assert.equal(await prisma.kiorlyPayment.count({ where: { invoiceId: { in: [a.invoiceId, b.invoiceId] } } }), 0);
    });

    it("an unknown outcome (timeout) retries later with the SAME idempotency key, so Kiorly Pay returns the first charge", async () => {
      const { tenantId, invoiceId } = await saasInvoice("indoubt"); flagOn.add(tenantId); seedMethod(tenantId);
      const real = api.chargeSavedMethod.bind(api); const keys: string[] = [];
      api.chargeSavedMethod = async (id, x, c) => { keys.push(c!.idempotencyKey!); if (keys.length === 1) { await real(id, x, c); throw Object.assign(new Error("timeout"), { name: "AbortError" }); } return real(id, x, c); };
      try {
        assert.equal(await payments.tryAutoChargeForInvoice(invoiceId), true);
        assert.equal(await prisma.kiorlyPayment.count({ where: { invoiceId } }), 0);
        assert.ok((await prisma.kiorlyInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).nextAutoChargeAt! > new Date());
        await payments.tryAutoChargeForInvoice(invoiceId);
        assert.equal(keys[0], keys[1]);
        assert.equal(new Set([...api.intents.values()].filter((v) => v.subject.id === invoiceId).map((v) => v.id)).size, 1, "one charge at Kiorly Pay");
        assert.equal(await prisma.kiorlyPayment.count({ where: { invoiceId, provider: "kiorly_pay" } }), 1);
      } finally { api.chargeSavedMethod = real; }
    });
  });

  describe("Standalone model A (clinic invoice pay links)", () => {
    let tenantId = ""; let clinicId = ""; let patientId = ""; let fin: JwtUser;
    const invoice = (n: string, amount: number) => prisma.invoice.create({ data: { tenantId, clinicId, patientId, invoiceNumber: `WS5-${n}-${stamp}`, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "Test Patient", clinicNameEn: "B", clinicNameAr: "ف", clinicAddressEn: "a", clinicAddressAr: "ع", clinicPhone: "1", clinicEmail: "b@x.test", clinicLicenseNumber: "L", lines: { create: [{ purpose: "Consult", amountPaid: new Prisma.Decimal(String(amount)) }] } } });
    const paid = async (invoiceId: string) => (await prisma.billingPayment.aggregate({ where: { invoiceId }, _sum: { totalAmount: true } }))._sum.totalAmount?.toString() ?? "0";

    before(async () => {
      const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
      tenantId = (await prisma.tenant.create({ data: { name: `WS5A ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id; tenants.push(tenantId);
      clinicId = (await prisma.clinic.create({ data: { tenantId, nameEn: `WS5 Branch ${stamp}`, nameAr: "فرع", country: base.country, city: base.city, addressEn: "S", addressAr: "ش", locationUrl: "https://maps.example/ws5", timezone: base.timezone, phone: base.phone, email: `ws5.${stamp}@example.com`, licenseNumber: `WS5-${stamp}`, defaultCurrency: base.defaultCurrency } })).id;
      patientId = (await prisma.patient.create({ data: { tenantId, mrn: `WS5-${stamp}`, firstNameEn: "Test", lastNameEn: "Patient", gender: "UNKNOWN", phone: "+201055504099" } })).id;
      const u = await prisma.user.create({ data: { tenantId, email: `ws5.fin.${stamp}@example.com`, passwordHash: "x", displayName: "fin", role: UserRole.FINANCE_OFFICER } });
      fin = { userId: u.id, tenantId, email: u.email, role: UserRole.FINANCE_OFFICER, additionalRoles: [] } as unknown as JwtUser;
    });

    it("flag OFF: a classic link, no intent, no checkout URL", async () => {
      const inv = await invoice("off", 100);
      const l = await collections.createLink(fin, { context: "CLINIC_INVOICE", subjectId: inv.id, invoiceId: inv.id, clinicId });
      assert.equal(l.checkoutUrl, null);
      assert.equal((await prisma.clinicPayLink.findUniqueOrThrow({ where: { id: l.id } })).kiorlyPayIntentId, null);
    });

    it("flag ON: the link gets an intent; parallel signed SUCCEEDED deliveries record ONE clinic payment and consume the link", async () => {
      flagOn.add(tenantId);
      const inv = await invoice("on", 250);
      const l = await collections.createLink(fin, { context: "CLINIC_INVOICE", subjectId: inv.id, invoiceId: inv.id, clinicId });
      assert.ok(l.checkoutUrl);
      const row = await prisma.clinicPayLink.findUniqueOrThrow({ where: { id: l.id } });
      const intent = api.intents.get(row.kiorlyPayIntentId!)!;
      assert.deepEqual(intent.subject, { type: "CLINIC_PAY_LINK", id: l.id });
      assert.equal(intent.amount.amountMinor, 25000);
      assert.equal(JSON.stringify(intent).includes("Patient"), false, "nothing clinical or personal goes to the gateway");
      assert.ok((await collections.linkView(l.token)).checkoutUrl);

      const notFinal = intentEvent(intent.id, "PROCESSING");
      await payments.handleKiorlyPayEvent(notFinal.body, notFinal.headers);
      assert.equal(await paid(inv.id), "0");

      const ev = intentEvent(intent.id, "SUCCEEDED", { method: "card" });
      const ev2 = intentEvent(intent.id, "SUCCEEDED", { method: "card" }); // a redelivery under a different event id
      const results = await Promise.all([ev, ev, ev2, ev, ev2].map((e) => payments.handleKiorlyPayEvent(e.body, e.headers)));
      assert.equal(results.filter((r) => (r as { applied?: boolean }).applied).length, 1);
      assert.equal(await paid(inv.id), "250");
      assert.equal(await prisma.billingPayment.count({ where: { invoiceId: inv.id } }), 1);
      const link = await prisma.clinicPayLink.findUniqueOrThrow({ where: { id: l.id } });
      assert.ok(link.usedAt); assert.ok(link.paymentId);
      const m = await prisma.clinicPayMatch.findUniqueOrThrow({ where: { tenantId_dedupeKey: { tenantId, dedupeKey: `KPAY:${intent.id}` } } });
      assert.equal(m.status, "APPLIED"); assert.equal(m.paymentId, link.paymentId);
    });

    it("amount mismatch, FAILED or another organisation never records money; a mismatch goes to finance review", async () => {
      const inv = await invoice("mismatch", 300);
      const l = await collections.createLink(fin, { context: "CLINIC_INVOICE", subjectId: inv.id, invoiceId: inv.id, clinicId });
      const intentId = (await prisma.clinicPayLink.findUniqueOrThrow({ where: { id: l.id } })).kiorlyPayIntentId!;
      const failed = intentEvent(intentId, "FAILED");
      assert.equal(((await payments.handleKiorlyPayEvent(failed.body, failed.headers)) as { reason?: string }).reason, "NOT_PAID");
      const forged = intentEvent(intentId, "SUCCEEDED", { merchantRef: { product: "CLINIC", orgId: "another-org" } });
      assert.equal(((await payments.handleKiorlyPayEvent(forged.body, forged.headers)) as { reason?: string }).reason, "UNKNOWN_INTENT");
      const short = intentEvent(intentId, "SUCCEEDED", { amountMinor: 100 });
      const r = await payments.handleKiorlyPayEvent(short.body, short.headers);
      assert.equal((r as { review?: boolean }).review, true);
      assert.equal(await paid(inv.id), "0");
      const m = await prisma.clinicPayMatch.findUniqueOrThrow({ where: { tenantId_dedupeKey: { tenantId, dedupeKey: `KPAY:${intentId}` } } });
      assert.equal(m.decision, "REVIEW"); assert.equal(m.status, "OPEN");
      assert.ok((await collections.queue(fin)).some((x) => x.id === m.id), "visible in the finance queue");
    });
  });
});
