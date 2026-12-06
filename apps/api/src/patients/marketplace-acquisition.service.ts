import { Injectable, Logger } from "@nestjs/common";
import { patientMarketplaceAcquisition as pma } from "@kiorex/engines";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";

export const MARKETPLACE_ACQUISITION_FLAG = "patients.marketplace_acquisition";

/**
 * ADR-110 Clinic adapter (P0 scaffold).
 *
 * After local patient registration, evaluate whether a Kiorex marketplace invitation
 * would be allowed. Never blocks registration. Never sends invitations while the
 * launch-locked flag is OFF (default). Never creates a Kiorex account.
 *
 * Invitation dispatch + permission UI land in a follow-up once counsel/pilot gates open.
 */
@Injectable()
export class MarketplaceAcquisitionService {
  private readonly log = new Logger(MarketplaceAcquisitionService.name);

  constructor(
    private readonly flags: FeatureFlagsService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Fire-and-forget after a successful local create. Failures are logged and swallowed
   * so Kiorex / flag / DB issues never break care registration (brief §4.1).
   */
  afterLocalRegistration(input: {
    tenantId: string;
    patientId: string;
    dob?: Date | null;
    phoneVerified?: boolean;
  }): void {
    void this.evaluateQuietly(input).catch((e) => {
      this.log.warn(`marketplace acquisition evaluate skipped: ${(e as Error)?.message ?? e}`);
    });
  }

  async evaluateQuietly(input: {
    tenantId: string;
    patientId: string;
    dob?: Date | null;
    phoneVerified?: boolean;
  }): Promise<pma.EligibilityResult | null> {
    const on = await this.flags.isEnabled(input.tenantId, MARKETPLACE_ACQUISITION_FLAG);
    if (!on) return null;

    // Org-level operating mode not yet persisted; until config UI ships, treat enabled+gate
    // as CONSENT_BASED only when flag is ON (still requires gate evidence for launch-locked).
    const cfg = pma.mergeAcquisitionConfig({
      enabled: true,
      operatingMode: "CONSENT_BASED",
    });

    const messagingOk = (await this.prisma.messagingConsent.count({
      where: { tenantId: input.tenantId, patientId: input.patientId, granted: true, channel: { in: ["WHATSAPP", "SMS"] } },
    }).catch(() => 0)) > 0;

    const prior = await this.prisma.auditLog.count({
      where: { tenantId: input.tenantId, resourceId: input.patientId, action: "marketplace.acquisition.eligible" },
    }).catch(() => 0);

    const result = pma.evaluateAcquisitionEligibility({
      config: cfg,
      marketCode: "EG",
      vertical: "CLINIC",
      dateOfBirth: input.dob ? input.dob.toISOString().slice(0, 10) : null,
      contactVerified: input.phoneVerified !== false,
      messagingConsentForInviteChannel: messagingOk,
      priorInvitationCount: prior,
      patientOptedOut: false,
      alreadyLinkedToKiorex: false,
    });

    if (result.eligible) {
      await this.prisma.auditLog.create({
        data: {
          tenantId: input.tenantId,
          action: "marketplace.acquisition.eligible",
          resource: "Patient",
          resourceId: input.patientId,
          patientId: input.patientId,
          metadata: { nextState: result.nextState, reasons: result.reasons },
        },
      }).catch(() => undefined);
    }
    return result;
  }
}
