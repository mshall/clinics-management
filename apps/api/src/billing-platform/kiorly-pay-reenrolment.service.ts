import { Injectable, Optional } from "@nestjs/common";
import { KiorlyPaymentMethodKind } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";
import { KiorlyPayRefundsService } from "./kiorly-pay-refunds.service";
import { KIORLY_PAY_FLAG } from "./kiorly-payment.service";
import { KIORLY_PAY_PROVIDER, type KiorlyPayGateway } from "./payment-gateways/kiorly-pay.gateway";
import { PaymentGatewayRegistry } from "./payment-gateways/payment-gateway.registry";

export type ReEnrolmentStatus = "READY" | "NEEDS_REENROLMENT" | "FLAG_OFF" | "UNKNOWN";

/**
 * WS5 re-enrolment readiness (read only). Provider tokens cannot move between provider accounts, so an organisation whose card was saved in the Clinic before the
 * migration renews through the legacy path until it saves a card through Kiorly Pay with MIT consent. This report lists, per organisation with such a card, whether
 * Kiorly Pay already holds an ACTIVE saved method with MIT consent for it (READY), not yet (NEEDS_REENROLMENT), the flag is off (FLAG_OFF: still legacy by design), or
 * Kiorly Pay could not be asked (UNKNOWN). It is the measurable gate for removing the legacy path (migration plan step 5). Only brand and last four digits are shown.
 */
@Injectable()
export class KiorlyPayReEnrolmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateways: PaymentGatewayRegistry,
    private readonly refunds: KiorlyPayRefundsService,
    @Optional() private readonly flags?: FeatureFlagsService,
  ) {}

  async report(user: JwtUser, q: { cursor?: string; limit?: number } = {}) {
    this.refunds.assertOperator(user);
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const gateway = this.gateways.get(KIORLY_PAY_PROVIDER) as KiorlyPayGateway | null;
    // organisations holding a card saved in the Clinic (legacy provider token), one row per organisation, stable order for paging
    const groups = await this.prisma.kiorlyPaymentMethod.groupBy({
      by: ["tenantId"],
      where: { kind: KiorlyPaymentMethodKind.CARD_TOKEN, provider: { not: KIORLY_PAY_PROVIDER }, tokenRef: { not: null }, ...(q.cursor ? { tenantId: { gt: q.cursor } } : {}) },
      orderBy: { tenantId: "asc" },
      take: limit + 1,
    });
    const page = groups.slice(0, limit);
    const rows = [];
    for (const g of page) {
      const legacy = await this.prisma.kiorlyPaymentMethod.findFirst({
        where: { tenantId: g.tenantId, kind: KiorlyPaymentMethodKind.CARD_TOKEN, provider: { not: KIORLY_PAY_PROVIDER }, tokenRef: { not: null } },
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
        select: { provider: true, brand: true, last4: true, expMonth: true, expYear: true },
      });
      const tenant = await this.prisma.tenant.findUnique({ where: { id: g.tenantId }, select: { name: true } });
      const on = this.flags ? await this.flags.isEnabled(g.tenantId, KIORLY_PAY_FLAG).catch(() => false) : false;
      let status: ReEnrolmentStatus;
      let kiorlyPay: { activeWithMit: number; other: number } | null = null;
      let note: string | null = null;
      if (!on) status = "FLAG_OFF";
      else if (!gateway) { status = "UNKNOWN"; note = "Kiorly Pay is not available"; }
      else {
        try {
          const { savedMethods } = await gateway.api.listSavedMethods(gateway.saasOrg(), { payerOrgRef: g.tenantId });
          const ok = savedMethods.filter((m) => m.status === "ACTIVE" && m.mitAllowed).length;
          kiorlyPay = { activeWithMit: ok, other: savedMethods.length - ok };
          status = ok > 0 ? "READY" : "NEEDS_REENROLMENT";
        } catch (e) {
          status = "UNKNOWN";
          const s = (e as { status?: number }).status;
          note = `Kiorly Pay could not be asked (${s ?? "no answer"} ${(e as { body?: { code?: string } }).body?.code ?? (e instanceof Error ? e.message : "")})`.slice(0, 200);
        }
      }
      rows.push({ tenantId: g.tenantId, name: tenant?.name ?? null, status, legacyCard: legacy, kiorlyPay, note });
    }
    const summary = { READY: 0, NEEDS_REENROLMENT: 0, FLAG_OFF: 0, UNKNOWN: 0 } as Record<ReEnrolmentStatus, number>;
    for (const r of rows) summary[r.status]++;
    return {
      tokenChargeEnabled: !!gateway?.cfg.tokenCharge,
      summary,
      organisations: rows,
      nextCursor: groups.length > limit ? page[page.length - 1]!.tenantId : null,
    };
  }
}
