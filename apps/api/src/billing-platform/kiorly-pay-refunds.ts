import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { KiorlyInvoiceStatus, KiorlyPaymentStatus, Prisma } from "@prisma/client";
import type { PrismaService } from "../prisma/prisma.service";
import { decimalToMinor, KIORLY_PAY_PROVIDER, type KiorlyPayGateway } from "./payment-gateways/kiorly-pay.gateway";

/**
 * WS5 refunds of Kiorly SaaS payments through Kiorly Pay (model C). One row per refund (KiorlyPaymentRefund):
 *   PENDING_APPROVAL -> (checker) SUBMITTED -> (signed callback) SUCCEEDED | FAILED;  PENDING_APPROVAL -> REJECTED.
 * The cap holds under concurrency: every new or approved refund is checked with the payment row locked, so PENDING_APPROVAL + SUBMITTED + SUCCEEDED never
 * exceeds the captured amount. Money moves on the invoice only when the signed SUCCEEDED callback settles the row (exactly once: guarded status transition).
 */
export const REFUND_OPEN_STATES = ["PENDING_APPROVAL", "SUBMITTED", "SUCCEEDED"] as const;
type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

const toDec = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);

/** Captured amount still refundable (captured minus open and settled refunds). */
export async function refundableRemaining(db: Db, payment: { id: string; amount: Prisma.Decimal }) {
  const agg = await db.kiorlyPaymentRefund.aggregate({ where: { paymentId: payment.id, status: { in: [...REFUND_OPEN_STATES] } }, _sum: { amount: true } });
  return payment.amount.sub(agg._sum.amount ?? 0);
}

/** Creates a refund row inside one transaction with the payment row locked (FOR UPDATE), refusing anything above what is still refundable. */
export async function createRefundRow(
  prisma: PrismaService,
  i: { paymentId: string; amount?: string; reason: string; requestedBy: string; status: "PENDING_APPROVAL" | "SUBMITTED"; idempotencyKey?: string },
) {
  const reason = i.reason?.trim() ?? "";
  if (reason.length < 5 || reason.length > 500) throw new BadRequestException({ code: "REFUND_REASON_REQUIRED", message: "A refund reason (5 to 500 characters) is required" });
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "KiorlyPayment" WHERE id = ${i.paymentId} FOR UPDATE`;
    const payment = await tx.kiorlyPayment.findUnique({ where: { id: i.paymentId } });
    if (!payment) throw new NotFoundException("Payment not found");
    if (payment.provider !== KIORLY_PAY_PROVIDER) throw new ConflictException({ code: "NOT_A_KIORLY_PAY_PAYMENT", message: "Only payments made through Kiorly Pay are refunded here" });
    if (payment.status !== KiorlyPaymentStatus.SUCCEEDED) throw new ConflictException({ code: "PAYMENT_NOT_REFUNDABLE", message: `A ${payment.status} payment cannot be refunded` });
    const remaining = await refundableRemaining(tx, payment);
    const amount = i.amount !== undefined ? toDec(i.amount) : remaining;
    if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2) throw new BadRequestException({ code: "INVALID_REFUND_AMOUNT", message: "The refund amount must be positive, with at most two decimals" });
    if (amount.gt(remaining)) throw new ConflictException({ code: "REFUND_EXCEEDS_CAPTURED", message: `At most ${remaining.toFixed(2)} ${payment.currency} can still be refunded`, remaining: remaining.toFixed(2) });
    return tx.kiorlyPaymentRefund.create({
      data: { paymentId: payment.id, tenantId: payment.tenantId, amount, currency: payment.currency, reason, status: i.status, requestedBy: i.requestedBy, idempotencyKey: i.idempotencyKey ?? `kpr_${payment.id}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}` },
    });
  });
}

/**
 * Sends a SUBMITTED row to Kiorly Pay (idempotent on the row id, so a re-send after an unknown outcome returns the first refund, never a second).
 * A refusal before anything happened (4xx) fails the row and frees its amount; an unknown outcome (timeout, 5xx) keeps it SUBMITTED for a re-send.
 */
export async function submitRefundRow(prisma: PrismaService, gateway: KiorlyPayGateway, refundId: string) {
  const row = await prisma.kiorlyPaymentRefund.findUniqueOrThrow({ where: { id: refundId } });
  if (row.status !== "SUBMITTED") return row;
  const payment = await prisma.kiorlyPayment.findUniqueOrThrow({ where: { id: row.paymentId } });
  try {
    const r = await gateway.api.createRefund(payment.providerRef, { orgId: gateway.saasOrg(), amountMinor: decimalToMinor(row.amount.toFixed(2)), reason: row.reason.slice(0, 200) }, { idempotencyKey: `clinic.refund.${row.id}` });
    // the callback may already have settled the row (and stored the id); only fill a missing reference
    await prisma.kiorlyPaymentRefund.updateMany({ where: { id: row.id, providerRef: null }, data: { providerRef: r.id } });
    return prisma.kiorlyPaymentRefund.findUniqueOrThrow({ where: { id: row.id } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return prisma.kiorlyPaymentRefund.update({ where: { id: row.id }, data: { status: "FAILED", failureNote: `refused by Kiorly Pay (${status} ${(e as { body?: { code?: string } }).body?.code ?? ""})`.slice(0, 300), settledAt: new Date() } });
    }
    return prisma.kiorlyPaymentRefund.update({ where: { id: row.id }, data: { failureNote: "outcome unknown (timeout or 5xx); re-send uses the same key" } });
  }
}

/**
 * A VERIFIED PaymentRefundStatusChanged for a refund row. Returns null when no row matches (then the caller's older path applies).
 * SUCCEEDED settles once: the invoice is reduced by the row's amount and the payment becomes REFUNDED when settled refunds reach the captured amount.
 */
export async function settleRefundEvent(prisma: PrismaService, data: { refundId?: string; intentId?: string; status?: string; amountMinor?: number; currency?: string }) {
  const refundId = data.refundId ? String(data.refundId) : "";
  let row = refundId ? await prisma.kiorlyPaymentRefund.findUnique({ where: { providerRef: refundId } }) : null;
  if (!row && refundId && data.intentId && Number.isInteger(data.amountMinor)) {
    // the callback can arrive before createRefund's answer stored the id: claim the one submitted row of that payment with that amount
    const payment = await prisma.kiorlyPayment.findUnique({ where: { providerRef: String(data.intentId) }, select: { id: true } });
    const candidates = payment ? await prisma.kiorlyPaymentRefund.findMany({ where: { paymentId: payment.id, status: "SUBMITTED", providerRef: null } }) : [];
    const match = candidates.filter((c) => decimalToMinor(c.amount.toFixed(2)) === data.amountMinor);
    if (match.length === 1) {
      await prisma.kiorlyPaymentRefund.updateMany({ where: { id: match[0]!.id, providerRef: null }, data: { providerRef: refundId } });
      row = await prisma.kiorlyPaymentRefund.findUnique({ where: { providerRef: refundId } });
    }
  }
  if (!row) return null;
  if (data.status === "FAILED") {
    const n = await prisma.kiorlyPaymentRefund.updateMany({ where: { id: row.id, status: "SUBMITTED" }, data: { status: "FAILED", settledAt: new Date(), failureNote: "Kiorly Pay reported the refund failed" } });
    return { ok: true, refund: true, refundId: row.id, status: "FAILED", duplicate: n.count === 0 };
  }
  if (data.status !== "SUCCEEDED") return { ok: true, ignored: true, refundId: row.id, reason: "NOT_FINAL" };
  if (Number.isInteger(data.amountMinor) && data.amountMinor !== decimalToMinor(row.amount.toFixed(2))) {
    await prisma.auditLog.create({ data: { tenantId: row.tenantId, actorId: null, action: "kiorly_payment.refund_amount_mismatch", resource: "KiorlyPaymentRefund", resourceId: row.id, metadata: { expectedMinor: decimalToMinor(row.amount.toFixed(2)), reportedMinor: data.amountMinor } } });
    return { ok: true, ignored: true, refundId: row.id, reason: "AMOUNT_MISMATCH" };
  }
  return prisma.$transaction(async (tx) => {
    const n = await tx.kiorlyPaymentRefund.updateMany({ where: { id: row!.id, status: "SUBMITTED" }, data: { status: "SUCCEEDED", settledAt: new Date() } });
    if (n.count === 0) return { ok: true, refund: true, refundId: row!.id, duplicate: true };
    await tx.$queryRaw`SELECT id FROM "KiorlyPayment" WHERE id = ${row!.paymentId} FOR UPDATE`;
    const payment = await tx.kiorlyPayment.findUniqueOrThrow({ where: { id: row!.paymentId } });
    const settled = await tx.kiorlyPaymentRefund.aggregate({ where: { paymentId: payment.id, status: "SUCCEEDED" }, _sum: { amount: true } });
    if ((settled._sum.amount ?? toDec(0)).gte(payment.amount)) await tx.kiorlyPayment.update({ where: { id: payment.id }, data: { status: KiorlyPaymentStatus.REFUNDED } });
    if (payment.invoiceId) {
      const invoice = await tx.kiorlyInvoice.findUniqueOrThrow({ where: { id: payment.invoiceId } });
      const paid = Prisma.Decimal.max(invoice.amountPaid.sub(row!.amount), toDec(0));
      await tx.kiorlyInvoice.update({ where: { id: invoice.id }, data: { amountPaid: paid, status: paid.lte(0) ? KiorlyInvoiceStatus.ISSUED : KiorlyInvoiceStatus.PARTIALLY_PAID, paidAt: null } });
    }
    await tx.auditLog.create({ data: { tenantId: row!.tenantId, actorId: null, action: "kiorly_payment.refund_settled", resource: "KiorlyPaymentRefund", resourceId: row!.id, metadata: { paymentId: payment.id, amount: row!.amount.toFixed(2), refundRef: refundId } } });
    return { ok: true, refund: true, refundId: row!.id, status: "SUCCEEDED", duplicate: false };
  });
}
