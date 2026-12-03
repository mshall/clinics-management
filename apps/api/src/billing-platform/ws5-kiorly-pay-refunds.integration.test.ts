/**
 * WS5 platform refunds of Kiorly SaaS payments through Kiorly Pay. Real Postgres, real services, the offline product API (signed callbacks).
 * Proves: who may refund (platform admin, platform finance; never a clinic's own finance officer), flag gate, mandatory reason, maker-checker, full and partial
 * refunds capped at the captured amount (also under parallel requests), money moved only by the signed SUCCEEDED callback and only once, FAILED frees the amount,
 * a callback that arrives before the refund id was stored, an unknown outcome re-sent with the same key, audit entries.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BillingInterval, KiorlyLineType, KiorlyPaymentStatus, PlanKey, SubscriptionStatus, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { CreditWalletService } from "../credits/credit-wallet.service";
import type { DunningService } from "../subscriptions/dunning.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { KiorlyInvoicesService } from "./kiorly-invoices.service";
import { KiorlyPayRefundsService } from "./kiorly-pay-refunds.service";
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
const refunds = new KiorlyPayRefundsService(svc, gateways, flags);
const stamp = Date.now(); let seq = 0;
const tenants: string[] = []; const users: string[] = [];

const refundEvent = (intentId: string, refundId: string, status: string, amountMinor: number) =>
  api.signedEvent("PaymentRefundStatusChanged", { refundId, intentId, status, amountMinor, currency: "EGP", sequence: ++seq, merchantRef: { product: "CLINIC", orgId: gateway.cfg.saasOrgId }, subject: { type: "SAAS_INVOICE", id: "x" } });
const deliver = (e: { body: string; headers: Record<string, string> }) => payments.handleKiorlyPayEvent(e.body, e.headers);
const code = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { const r = (e as { response?: { code?: string } }).response; return r?.code ?? (e as { status?: number }).status ?? String(e); } };

async function mkUser(role: UserRole, tenantId: string | null, tag: string): Promise<JwtUser> {
  const u = await prisma.user.create({ data: { tenantId, email: `ws5r.${tag}.${stamp}@example.com`, passwordHash: "x", displayName: tag, role } });
  users.push(u.id);
  return { userId: u.id, tenantId, email: u.email, role, additionalRoles: [] } as unknown as JwtUser;
}

/** An organisation with an issued 500.00 invoice paid through Kiorly Pay (confirmed by a signed SUCCEEDED callback). */
async function paidPayment(tag: string) {
  const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
  const plan = await prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.LITE } });
  const tenant = await prisma.tenant.create({ data: { name: `WS5R ${tag} ${stamp}`, nameAr: "WS5R", baseCurrency: "EGP", marketId: market.id, deploymentCell: "frankfurt" } });
  tenants.push(tenant.id); flagOn.add(tenant.id);
  await prisma.subscription.create({ data: { tenantId: tenant.id, planId: plan.id, status: SubscriptionStatus.ACTIVE, interval: BillingInterval.MONTHLY, clinicianSeats: 1, currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
  const d = await invoices.createDraft(tenant.id, { periodKey: `ws5r-${tag}-${stamp}`, periodStart: new Date("2026-11-01T00:00:00Z"), periodEnd: new Date("2026-11-30T23:59:59Z"), currency: "EGP", lines: [{ type: KiorlyLineType.SUBSCRIPTION, descEn: "Pro", descAr: "برو", quantity: 1, unitAmount: 500, amount: 500 }] });
  await prisma.kiorlyInvoice.update({ where: { id: d.id }, data: { status: "ISSUED" } });
  const r = (await payments.payInvoice(tenant.id, d.id, { method: "paymob" })) as { providerRef: string };
  const v = api.intents.get(r.providerRef)!;
  await deliver(api.signedEvent("PaymentIntentStatusChanged", { intentId: v.id, status: "SUCCEEDED", sequence: ++seq, merchantRef: { product: "CLINIC", ...v.merchantRef }, subject: v.subject, amountMinor: 50000, currency: "EGP" }));
  const p = await prisma.kiorlyPayment.findUniqueOrThrow({ where: { providerRef: v.id } });
  assert.equal(p.status, KiorlyPaymentStatus.SUCCEEDED);
  return { tenantId: tenant.id, invoiceId: d.id, payment: p, intentId: v.id };
}
const paid = async (invoiceId: string) => (await prisma.kiorlyInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).amountPaid.toFixed(2);

describe("WS5 platform refunds of Kiorly SaaS payments through Kiorly Pay", () => {
  let admin1: JwtUser; let admin2: JwtUser; let platformFinance: JwtUser; let clinicFinance: JwtUser;
  before(async () => {
    await prisma.$connect();
    admin1 = await mkUser(UserRole.PLATFORM_SUPER_ADMIN, null, "admin1");
    admin2 = await mkUser(UserRole.PLATFORM_SUPER_ADMIN, null, "admin2");
    platformFinance = await mkUser(UserRole.FINANCE_OFFICER, null, "pfin");
  });
  after(async () => {
    for (const id of tenants) { await prisma.kiorlyPaymentRefund.deleteMany({ where: { tenantId: id } }); await prisma.tenant.delete({ where: { id } }).catch(() => undefined); }
    await prisma.user.deleteMany({ where: { id: { in: users } } }).catch(() => undefined);
    setKiorlyPayGatewayForTests(null);
    await prisma.$disconnect();
  });

  it("only platform operators: a clinic's own finance officer is refused; the flag must be on; the reason is mandatory; legacy payments are not refunded here", async () => {
    const { tenantId, payment } = await paidPayment("roles");
    clinicFinance = await mkUser(UserRole.FINANCE_OFFICER, tenantId, "cfin");
    assert.equal(await code(refunds.request(clinicFinance, payment.id, { reason: "customer asked" })), "PLATFORM_FINANCE_REQUIRED");
    assert.equal(await code(refunds.request(admin1, payment.id, { reason: "no" })), "REFUND_REASON_REQUIRED");
    flagOn.delete(tenantId);
    assert.equal(await code(refunds.request(admin1, payment.id, { reason: "customer asked" })), "KIORLY_PAY_FLAG_OFF");
    flagOn.add(tenantId);
    assert.equal(await code(refunds.request(platformFinance, payment.id, { amount: "10.00", reason: "platform finance can request" })), "OK");
    const legacy = await prisma.kiorlyPayment.create({ data: { tenantId, provider: "paymob", providerRef: `legacy_${stamp}`, amount: "500", currency: "EGP", status: KiorlyPaymentStatus.SUCCEEDED, idempotencyKey: `legacy_${stamp}` } });
    assert.equal(await code(refunds.request(admin1, legacy.id, { reason: "customer asked" })), "NOT_A_KIORLY_PAY_PAYMENT");
  });

  it("maker-checker, partial then full: the requester cannot approve; money moves only on the signed SUCCEEDED callback, once; the payment is REFUNDED at the end", async () => {
    const { payment, invoiceId, intentId } = await paidPayment("partial");
    const r1 = await refunds.request(admin1, payment.id, { amount: "200.00", reason: "service outage credit" });
    assert.equal(r1.status, "PENDING_APPROVAL");
    assert.equal(await code(refunds.decide(admin1, r1.id, { approve: true })), "TWO_PERSON_RULE");
    const s1 = await refunds.decide(admin2, r1.id, { approve: true, note: "checked" });
    assert.equal(s1.status, "SUBMITTED"); assert.ok(s1.refundRef);
    assert.equal(await code(refunds.decide(platformFinance, r1.id, { approve: true })), "REFUND_ALREADY_DECIDED");
    assert.equal(await paid(invoiceId), "500.00", "approval alone moves no money");
    const ok = refundEvent(intentId, s1.refundRef!, "SUCCEEDED", 20000);
    await deliver(ok); await deliver(ok); await deliver(refundEvent(intentId, s1.refundRef!, "SUCCEEDED", 20000)); // redelivery, also under a new event id
    assert.equal(await paid(invoiceId), "300.00");
    assert.equal((await prisma.kiorlyPayment.findUniqueOrThrow({ where: { id: payment.id } })).status, KiorlyPaymentStatus.SUCCEEDED, "partial: still a (partly refunded) success");
    assert.equal((await refunds.list(admin1, payment.id)).refundable, "300.00");
    // the rest: no amount = full remainder
    const r2 = await refunds.request(admin2, payment.id, { reason: "account closed, refund the rest" });
    assert.equal(r2.amount, "300.00");
    const s2 = await refunds.decide(admin1, r2.id, { approve: true });
    await deliver(refundEvent(intentId, s2.refundRef!, "SUCCEEDED", 30000));
    assert.equal(await paid(invoiceId), "0.00");
    assert.equal((await prisma.kiorlyPayment.findUniqueOrThrow({ where: { id: payment.id } })).status, KiorlyPaymentStatus.REFUNDED);
    assert.equal(await code(refunds.request(admin1, payment.id, { amount: "1.00", reason: "one more please" })), "PAYMENT_NOT_REFUNDABLE");
    const actions = (await prisma.auditLog.findMany({ where: { resource: "KiorlyPaymentRefund", resourceId: { in: [r1.id, r2.id] } }, select: { action: true } })).map((a) => a.action).sort();
    assert.deepEqual([...new Set(actions)], ["kiorly_payment.refund_approved", "kiorly_payment.refund_requested", "kiorly_payment.refund_settled", "kiorly_payment.refund_submitted"]);
  });

  it("never above the captured amount: pending requests count, parallel requests cannot overshoot, rejection and FAILED free the amount", async () => {
    const { payment, invoiceId, intentId } = await paidPayment("cap");
    await refunds.request(admin1, payment.id, { amount: "400.00", reason: "large goodwill credit" });
    assert.equal(await code(refunds.request(admin1, payment.id, { amount: "100.01", reason: "would exceed the cap" })), "REFUND_EXCEEDS_CAPTURED");
    // six operators at once, each on its OWN database connection (separate clients), so the requests really overlap
    const clients = Array.from({ length: 6 }, () => createPrismaClient());
    try {
      await Promise.all(clients.map((c) => c.$connect()));
      const services = clients.map((c) => new KiorlyPayRefundsService(c as unknown as PrismaService, gateways, flags));
      const parallel = await Promise.all(services.map((sv) => code(sv.request(admin2, payment.id, { amount: "60.00", reason: "parallel request" }))));
      assert.deepEqual(parallel.filter((x) => x === "OK").length, 1, "only one 60.00 fits in the remaining 100.00");
    } finally { await Promise.all(clients.map((c) => c.$disconnect())); }
    assert.equal((await refunds.list(admin1, payment.id)).refundable, "40.00");
    // reject the 400 -> it is refundable again
    const rows = (await refunds.list(admin1, payment.id)).refunds;
    const big = rows.find((r) => r.amount === "400.00")!;
    await refunds.decide(admin2, big.id, { approve: false, note: "not justified" });
    assert.equal((await refunds.list(admin1, payment.id)).refundable, "440.00");
    // a FAILED refund also frees its amount and moves no money
    const r = await refunds.request(admin1, payment.id, { amount: "100.00", reason: "try a refund" });
    const s = await refunds.decide(admin2, r.id, { approve: true });
    await deliver(refundEvent(intentId, s.refundRef!, "FAILED", 10000));
    assert.equal((await prisma.kiorlyPaymentRefund.findUniqueOrThrow({ where: { id: r.id } })).status, "FAILED");
    assert.equal((await refunds.list(admin1, payment.id)).refundable, "440.00");
    assert.equal(await paid(invoiceId), "500.00");
    // a callback reporting another amount than the row changes nothing
    const r3 = await refunds.request(admin1, payment.id, { amount: "50.00", reason: "check the amount" });
    const s3 = await refunds.decide(admin2, r3.id, { approve: true });
    assert.equal(((await deliver(refundEvent(intentId, s3.refundRef!, "SUCCEEDED", 99))) as { reason?: string }).reason, "AMOUNT_MISMATCH");
    assert.equal(await paid(invoiceId), "500.00");
  });

  it("a callback that arrives before the refund id was stored settles the right row once; an unknown outcome is re-sent with the same key", async () => {
    const { payment, invoiceId, intentId } = await paidPayment("race");
    const real = api.createRefund.bind(api);
    // Kiorly Pay delivers the SUCCEEDED callback before createRefund has answered the Clinic
    api.createRefund = async (id, x, c) => { const out = await real(id, x, c); await deliver(refundEvent(intentId, out.id, "SUCCEEDED", x.amountMinor!)); return out; };
    try {
      const r = await refunds.request(admin1, payment.id, { amount: "120.00", reason: "early callback case" });
      const s = await refunds.decide(admin2, r.id, { approve: true });
      assert.equal(s.status, "SUCCEEDED"); assert.ok(s.refundRef);
      assert.equal(await paid(invoiceId), "380.00");
    } finally { api.createRefund = real; }
    const keys: string[] = [];
    api.createRefund = async (id, x, c) => { keys.push(c!.idempotencyKey!); if (keys.length === 1) throw Object.assign(new Error("timeout"), { name: "AbortError" }); return real(id, x, c); };
    try {
      const r = await refunds.request(admin1, payment.id, { amount: "30.00", reason: "unknown outcome case" });
      const s = await refunds.decide(admin2, r.id, { approve: true });
      assert.equal(s.status, "SUBMITTED"); assert.equal(s.refundRef, null); assert.match(s.failureNote!, /outcome unknown/);
      assert.equal(await code(refunds.resend(clinicFinance, r.id)), "PLATFORM_FINANCE_REQUIRED");
      const again = await refunds.resend(platformFinance, r.id);
      assert.ok(again.refundRef); assert.equal(keys[0], keys[1], "same idempotency key: never a second refund");
      assert.equal(await code(refunds.resend(admin1, r.id)), "NOTHING_TO_RESEND");
    } finally { api.createRefund = real; }
  });
});
