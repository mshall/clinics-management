import { createHash, randomUUID } from "node:crypto";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { MarketplaceAcquisitionInviteState } from "@prisma/client";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { requireFeature } from "../feature-flags/require-feature";
import { PrismaService } from "../prisma/prisma.service";
import {
  assertSendBlocked,
  canMintClaim,
  nextInviteState,
  type InvitePermissionAction,
  type InviteRowState,
} from "./acquisition-invite";
import { MARKETPLACE_ACQUISITION_FLAG, MarketplaceAcquisitionService } from "./marketplace-acquisition.service";

const DEFAULT_TTL_MS = 7 * 86_400_000;

@Injectable()
export class AcquisitionInviteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly marketplace: MarketplaceAcquisitionService,
  ) {}

  private async requireFlag(tenantId: string) {
    await requireFeature(this.flags, tenantId, MARKETPLACE_ACQUISITION_FLAG);
  }

  async list(tenantId: string, patientId: string) {
    await this.requireFlag(tenantId);
    await this.assertPatient(tenantId, patientId);
    return this.prisma.marketplaceAcquisitionInvite.findMany({
      where: { tenantId, patientId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
  }

  async requestPermission(tenantId: string, patientId: string, actorUserId: string) {
    await this.requireFlag(tenantId);
    await this.assertPatient(tenantId, patientId);
    const expiresAt = new Date(Date.now() + DEFAULT_TTL_MS);
    const row = await this.prisma.marketplaceAcquisitionInvite.create({
      data: {
        tenantId,
        patientId,
        state: "PERMISSION_PENDING",
        permissionRequestedBy: actorUserId,
        expiresAt,
      },
    });
    await this.audit(tenantId, patientId, "marketplace.acquisition.permission_requested", { inviteId: row.id });
    return row;
  }

  async act(
    tenantId: string,
    patientId: string,
    inviteId: string,
    action: InvitePermissionAction,
    actorUserId: string,
  ) {
    await this.requireFlag(tenantId);
    const row = await this.prisma.marketplaceAcquisitionInvite.findFirst({ where: { id: inviteId, tenantId, patientId } });
    if (!row) throw new NotFoundException("INVITE_NOT_FOUND");

    const now = new Date();
    let next: InviteRowState;
    try {
      next = nextInviteState(row.state as InviteRowState, action, now, row.expiresAt);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }

    const data: {
      state: MarketplaceAcquisitionInviteState;
      permissionAuthorizedBy?: string;
      permissionDeclinedBy?: string;
      authorizedAt?: Date;
      declinedAt?: Date;
      cancelledAt?: Date;
      queuedAt?: Date;
    } = { state: next as MarketplaceAcquisitionInviteState };

    if (action === "AUTHORIZE") {
      data.permissionAuthorizedBy = actorUserId;
      data.authorizedAt = now;
    } else if (action === "DECLINE") {
      data.permissionDeclinedBy = actorUserId;
      data.declinedAt = now;
    } else if (action === "CANCEL") {
      data.cancelledAt = now;
    }

    const updated = await this.prisma.marketplaceAcquisitionInvite.update({ where: { id: row.id }, data });
    await this.audit(tenantId, patientId, `marketplace.acquisition.${action.toLowerCase()}`, { inviteId, state: next });
    return updated;
  }

  /**
   * Mint claim into an AUTHORIZED invite and mark QUEUED for local queue only.
   * Never calls MessagingHub / never sets sentAt.
   */
  async mintAndQueue(tenantId: string, patientId: string, inviteId: string, actor: {
    providerDisplayName: string;
    orgRefHash: string;
    branchLabel?: string;
    locale?: "ar" | "en";
  }) {
    await this.requireFlag(tenantId);
    const row = await this.prisma.marketplaceAcquisitionInvite.findFirst({ where: { id: inviteId, tenantId, patientId } });
    if (!row) throw new NotFoundException("INVITE_NOT_FOUND");
    if (!canMintClaim(row.state as InviteRowState)) throw new BadRequestException("INVITE_NOT_AUTHORIZED");

    const minted = await this.marketplace.mintActivationClaimQuietly({
      tenantId,
      patientId,
      providerDisplayName: actor.providerDisplayName,
      orgRefHash: actor.orgRefHash,
      branchLabel: actor.branchLabel,
      locale: actor.locale,
    });
    if (!minted) throw new BadRequestException("INVITE_MINT_FAILED");

    const tokenHash = createHash("sha256").update(minted.token).digest("hex");
    const updated = await this.prisma.marketplaceAcquisitionInvite.update({
      where: { id: row.id },
      data: {
        state: "QUEUED",
        jti: minted.jti,
        tokenHash,
        queuedAt: new Date(),
        // sentAt intentionally omitted
      },
    });
    await this.audit(tenantId, patientId, "marketplace.acquisition.queued_local", { inviteId, jti: minted.jti });
    // Return token only to authorized staff for fixture/testing while flag ON; production send remains blocked.
    return { invite: updated, activationToken: minted.token };
  }

  /** Hard stop: never integrate MessagingHub from this service. */
  dispatchSend(): never {
    return assertSendBlocked();
  }

  private async assertPatient(tenantId: string, patientId: string) {
    const p = await this.prisma.patient.findFirst({ where: { id: patientId, tenantId, deletedAt: null }, select: { id: true } });
    if (!p) throw new NotFoundException("PATIENT_NOT_FOUND");
  }

  private async audit(tenantId: string, patientId: string, action: string, metadata: Record<string, unknown>) {
    await this.prisma.auditLog.create({
      data: {
        tenantId,
        action,
        resource: "MarketplaceAcquisitionInvite",
        resourceId: String(metadata.inviteId ?? patientId),
        patientId,
        metadata: { ...metadata, correlationId: randomUUID() },
      },
    }).catch(() => undefined);
  }
}
