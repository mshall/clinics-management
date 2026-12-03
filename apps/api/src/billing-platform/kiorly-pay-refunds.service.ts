import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { KiorlyPaymentStatus, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { hasRole } from "../common/effective-roles";
import { isPlatformSuperAdmin } from "../common/platform-super-admin";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";
import { createRefundRow, refundableRemaining, submitRefundRow } from "./kiorly-pay-refunds";
import { KIORLY_PAY_FLAG } from "./kiorly-payment.service";
import { KIORLY_PAY_PROVIDER, type KiorlyPayGateway } from "./payment-gateways/kiorly-pay.gateway";
import { PaymentGatewayRegistry } from "./payment-gateways/payment-gateway.registry";

/**
 * Platform refunds of Kiorly SaaS payments through Kiorly Pay (WS5). Who: platform super admins and platform finance (FINANCE_OFFICER with no organisation);
 * a clinic's own finance officer never refunds Kiorly's money. Maker-checker: the requester cannot approve. Full or partial, reason mandatory, audited, capped
 * at the captured amount; the money moves only when the signed refund callback settles it. Behind clinic.kiorly_pay_gateway for the billed organisation.
 */
@Injectable()
export class KiorlyPayRefundsService {
  constructor(private readonly prisma: PrismaService, private readonly gateways: PaymentGatewayRegistry, @Optional() private readonly flags?: FeatureFlagsService) {}

  assertOperator(user: JwtUser) {
    if (isPlatformSuperAdmin(user)) return;
    if (!user.tenantId && hasRole(user, UserRole.FINANCE_OFFICER)) return;
    throw new ForbiddenException({ code: "PLATFORM_FINANCE_REQUIRED", message: "Only Kiorly platform administrators or platform finance can refund a Kiorly payment" });
  }

  private gateway() {
    const g = this.gateways.get(KIORLY_PAY_PROVIDER) as KiorlyPayGateway | null;
    if (!g) throw new ConflictException("Kiorly Pay is not available");
    return g;
  }

  private async payment(paymentId: string) {
    const p = await this.prisma.kiorlyPayment.findUnique({ where: { id: paymentId } });
    if (!p) throw new NotFoundException("Payment not found");
    if (p.provider !== KIORLY_PAY_PROVIDER) throw new ConflictException({ code: "NOT_A_KIORLY_PAY_PAYMENT", message: "Only payments made through Kiorly Pay are refunded here" });
    const on = this.flags ? await this.flags.isEnabled(p.tenantId, KIORLY_PAY_FLAG).catch(() => false) : false;
    if (!on) throw new ConflictException({ code: "KIORLY_PAY_FLAG_OFF", message: "Kiorly Pay is not enabled for this organisation (clinic.kiorly_pay_gateway)" });
    return p;
  }

  private audit(user: JwtUser, tenantId: string, action: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.prisma.auditLog.create({ data: { tenantId, actorId: user.userId, action, resource: "KiorlyPaymentRefund", resourceId, metadata: metadata as never } });
  }

  async list(user: JwtUser, paymentId: string) {
    this.assertOperator(user);
    const p = await this.payment(paymentId);
    const refunds = await this.prisma.kiorlyPaymentRefund.findMany({ where: { paymentId: p.id }, orderBy: { createdAt: "asc" } });
    return { paymentId: p.id, captured: p.amount.toFixed(2), currency: p.currency, status: p.status, refundable: (await refundableRemaining(this.prisma, p)).toFixed(2), refunds: refunds.map(view) };
  }

  /** Maker: request a full (no amount) or partial refund. Nothing is sent to Kiorly Pay until a second operator approves. */
  async request(user: JwtUser, paymentId: string, body: { amount?: string; reason: string }) {
    this.assertOperator(user);
    const p = await this.payment(paymentId);
    const row = await createRefundRow(this.prisma, { paymentId: p.id, amount: body.amount, reason: body.reason, requestedBy: user.userId, status: "PENDING_APPROVAL" });
    await this.audit(user, p.tenantId, "kiorly_payment.refund_requested", row.id, { paymentId: p.id, amount: row.amount.toFixed(2), reason: row.reason });
    return view(row);
  }

  /** Checker: approve (submits to Kiorly Pay) or reject. The requester cannot decide their own refund; one decision wins under concurrency. */
  async decide(user: JwtUser, refundId: string, body: { approve: boolean; note?: string }) {
    this.assertOperator(user);
    const row = await this.prisma.kiorlyPaymentRefund.findUnique({ where: { id: refundId } });
    if (!row) throw new NotFoundException("Refund not found");
    if (row.requestedBy === user.userId) throw new ForbiddenException({ code: "TWO_PERSON_RULE", message: "The person who requested a refund cannot approve or reject it" });
    const p = await this.payment(row.paymentId);
    if (body.approve && p.status !== KiorlyPaymentStatus.SUCCEEDED) throw new ConflictException({ code: "PAYMENT_NOT_REFUNDABLE", message: `A ${p.status} payment cannot be refunded` });
    const next = body.approve ? "SUBMITTED" : "REJECTED";
    const n = await this.prisma.kiorlyPaymentRefund.updateMany({ where: { id: row.id, status: "PENDING_APPROVAL" }, data: { status: next, decidedBy: user.userId, decidedAt: new Date(), decisionNote: body.note?.trim().slice(0, 300) || null, ...(body.approve ? { submittedAt: new Date() } : {}) } });
    if (!n.count) throw new ConflictException({ code: "REFUND_ALREADY_DECIDED", message: "This refund was already decided" });
    await this.audit(user, row.tenantId, body.approve ? "kiorly_payment.refund_approved" : "kiorly_payment.refund_rejected", row.id, { paymentId: row.paymentId, amount: row.amount.toFixed(2), requestedBy: row.requestedBy, note: body.note ?? null });
    if (!body.approve) return view(await this.prisma.kiorlyPaymentRefund.findUniqueOrThrow({ where: { id: row.id } }));
    const sent = await submitRefundRow(this.prisma, this.gateway(), row.id);
    await this.audit(user, row.tenantId, "kiorly_payment.refund_submitted", row.id, { refundRef: sent.providerRef, status: sent.status, note: sent.failureNote });
    return view(sent);
  }

  /** Re-send an approved refund whose outcome is unknown (no Kiorly Pay id yet). Same idempotency key: Kiorly Pay returns the first refund, never a second. */
  async resend(user: JwtUser, refundId: string) {
    this.assertOperator(user);
    const row = await this.prisma.kiorlyPaymentRefund.findUnique({ where: { id: refundId } });
    if (!row) throw new NotFoundException("Refund not found");
    if (row.status !== "SUBMITTED" || row.providerRef) throw new ConflictException({ code: "NOTHING_TO_RESEND", message: "Only an approved refund without a Kiorly Pay reference can be re-sent" });
    await this.payment(row.paymentId);
    const sent = await submitRefundRow(this.prisma, this.gateway(), row.id);
    await this.audit(user, row.tenantId, "kiorly_payment.refund_resent", row.id, { refundRef: sent.providerRef, status: sent.status });
    return view(sent);
  }
}

function view(r: { id: string; paymentId: string; amount: { toFixed(n: number): string }; currency: string; reason: string; status: string; requestedBy: string; decidedBy: string | null; decidedAt: Date | null; providerRef: string | null; settledAt: Date | null; failureNote: string | null; createdAt: Date }) {
  return { id: r.id, paymentId: r.paymentId, amount: r.amount.toFixed(2), currency: r.currency, reason: r.reason, status: r.status, requestedBy: r.requestedBy, decidedBy: r.decidedBy, decidedAt: r.decidedAt, refundRef: r.providerRef, settledAt: r.settledAt, failureNote: r.failureNote, createdAt: r.createdAt };
}
