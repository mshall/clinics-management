import { ConflictException, BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { RxSnapshotStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";
import { assertPrescribingDoctor, erxLifecycleV2Enabled, ERX_ACTOR_NOT_ALLOWED, type RxPrincipal } from "./rx-actor";
import { enqueueRxLifecycleEvent, isRxCancelReasonCode, prescriptionCancelledData, rxPrescriptionId, type RxCancelReasonCode } from "./rx-lifecycle-events";

export const ERX_REVOKE_DISABLED = "ERX_REVOKE_DISABLED";

/**
 * WP2 (flag ERX_LIFECYCLE_V2, OFF): explicit REVOKE of an issued prescription, distinct from CANCEL.
 * CANCELLED is the doctor withdrawing something issued in error before it was relied on; REVOKED is the post-issue withdrawal for a clinical or regulatory reason
 * (and the only status the policy engine may set, for example a licence that stopped being valid). Both end the prescription.
 * Rules: the signed snapshot row, its signature and the version chain stay (nothing is deleted or rewritten); every QR/PDF token is revoked so the public page says REVOKED;
 * a free-text reason stays in the Clinic and only a closed reason code travels; dispensing history is a Pharmacy record and is not touched here.
 * Pharmacies learn of it through the existing `PrescriptionCancelled` event until the contracts programme adds a `PrescriptionRevoked` event (WP9); the Clinic and the
 * verification page already distinguish the two.
 */
@Injectable()
export class RxRevocationService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async revoke(principal: RxPrincipal, a: { tenantId: string; encounterId: string; reason: string; reasonCode?: string; env?: NodeJS.ProcessEnv }) {
    if (!erxLifecycleV2Enabled(a.env)) throw new NotFoundException({ message: "Not available", errorCode: ERX_REVOKE_DISABLED });
    const reason = (a.reason ?? "").trim();
    if (reason.length < 3) throw new BadRequestException({ message: "A revocation reason is required", errorCode: "RX_REVOKE_REASON_REQUIRED" });
    if (a.reasonCode != null && !isRxCancelReasonCode(a.reasonCode)) throw new BadRequestException({ message: "Unknown reason code", errorCode: "RX_REVOKE_REASON_CODE_INVALID" });
    const code: RxCancelReasonCode = isRxCancelReasonCode(a.reasonCode) ? a.reasonCode : "OTHER";
    const enc = await this.prisma.encounter.findFirst({
      where: { id: a.encounterId, tenantId: a.tenantId },
      select: { id: true, clinicId: true, patientId: true, clinicianId: true, patient: { select: { isSample: true } } },
    });
    if (!enc) throw new NotFoundException("Visit not found");
    // Who may revoke: the prescribing doctor, or the policy engine (licence or regulatory change). Nobody else, including administrators and AI.
    let actorId: string | null;
    if (principal.kind === "POLICY") actorId = null;
    else if (principal.kind === "USER") actorId = assertPrescribingDoctor(principal, { tenantId: a.tenantId, prescriberUserId: enc.clinicianId }).userId;
    else throw new ForbiddenException({ message: "Only the prescribing doctor can revoke a prescription", errorCode: ERX_ACTOR_NOT_ALLOWED, reason: principal.kind });

    const latest = await this.prisma.prescriptionSnapshot.findFirst({ where: { tenantId: a.tenantId, encounterId: a.encounterId }, orderBy: { version: "desc" } });
    if (!latest) throw new ConflictException({ message: "There is no issued prescription to revoke", errorCode: "RX_NOTHING_ISSUED" });
    if (latest.status === RxSnapshotStatus.REVOKED) return { revoked: true, alreadyRevoked: true, version: latest.version, revokedTokens: 0 };
    if (latest.status === RxSnapshotStatus.CANCELLED) throw new ConflictException({ message: "This prescription was already cancelled", errorCode: "RX_ALREADY_CANCELLED" });
    if (latest.status !== RxSnapshotStatus.ISSUED) throw new ConflictException({ message: "This prescription version was superseded; revoke the current one", errorCode: "RX_SUPERSEDED" });

    const now = new Date();
    const out = await this.prisma.$transaction(async (tx) => {
      // status guard: two concurrent revokes are one state change
      const moved = await tx.prescriptionSnapshot.updateMany({
        where: { id: latest.id, status: RxSnapshotStatus.ISSUED },
        data: { status: RxSnapshotStatus.REVOKED, revokedAt: now, revokedByUserId: actorId, revokeReason: reason, revokeReasonCode: code },
      });
      if (moved.count === 0) return { won: false as const, revoked: 0, eventId: null as string | null };
      const res = await tx.prescriptionVerificationToken.updateMany({ where: { tenantId: a.tenantId, encounterId: a.encounterId, revokedAt: null }, data: { revokedAt: now, revokeReason: "REVOKED" } });
      const eventId = await enqueueRxLifecycleEvent(tx, {
        tenantId: a.tenantId, encounterId: a.encounterId, patientIsSample: enc.patient.isSample, kind: "CANCELLED", prescriptionId: rxPrescriptionId(a.encounterId, latest.version),
        data: prescriptionCancelledData({ encounterId: a.encounterId, version: latest.version, clinicId: enc.clinicId, patientRef: enc.patientId, digestSha256: latest.digestSha256, reasonCode: code, cancelledAt: now, cancelledById: actorId ?? "policy" }),
      });
      return { won: true as const, revoked: res.count, eventId };
    });
    if (!out.won) return { revoked: true, alreadyRevoked: true, version: latest.version, revokedTokens: 0 };
    await this.audit.recordEvent({
      tenantId: a.tenantId, actorId, clinicId: enc.clinicId, action: "RX_REVOKED", resource: "Encounter", resourceId: enc.id,
      metadata: { patientId: enc.patientId, snapshotId: latest.id, version: latest.version, reasonCode: code, actor: principal.kind, revokedTokens: out.revoked, ...(out.eventId ? { outboxEventId: out.eventId } : {}) },
    });
    return { revoked: true, alreadyRevoked: false, version: latest.version, revokedTokens: out.revoked, notified: !!out.eventId };
  }
}
