import { ForbiddenException } from "@nestjs/common";
import { ErxPrescriberGate, VerificationStatus, type PrismaClient } from "@prisma/client";
import type { AuditService } from "../audit/audit.service";
import { clinicianRestriction } from "../clinician-verification/clinical-capabilities.contract";

/**
 * ERX P0-2 (E-07) — a prescription may only be signed or issued by a practitioner who is VERIFIED for their profession and whose
 * verification has not expired. Tenant setting 'erx.require_verified_prescriber' (Tenant.erxRequireVerifiedPrescriber):
 *   OFF     existing organisations (default): nothing checked, nothing recorded;
 *   WARN    an audit event ERX_PRESCRIBER_NOT_VERIFIED_WARN is recorded and a non-blocking warning is returned to the UI;
 *   ENFORCE new organisations: 403 PRACTITIONER_NOT_VERIFIED.
 * There is no SUSPENDED state in VerificationStatus yet (ERX backlog P4-1); EXPIRED and a passed nextReverifyAt cover "expired".
 */
export const PRACTITIONER_NOT_VERIFIED = "PRACTITIONER_NOT_VERIFIED";
export const ERX_GATE_SETTING_KEY = "erx.require_verified_prescriber";

export type PrescriberIneligibleReason = "NOT_VERIFIED" | "EXPIRED" | "PROFESSION_MISMATCH";
export type PrescriberEligibility = { eligible: true; status: string } | { eligible: false; reason: PrescriberIneligibleReason; status: string };
export type ErxWarning = { code: typeof PRACTITIONER_NOT_VERIFIED; reason: PrescriberIneligibleReason };

/** Pure rule. `row` is the clinician's verification record (null when none was ever submitted). */
export function assessPrescriber(
  row: { status: VerificationStatus; verifiedProfession: string | null; nextReverifyAt: Date | null } | null,
  currentProfession: string | null,
  now = new Date(),
): PrescriberEligibility {
  if (!row) return { eligible: false, reason: "NOT_VERIFIED", status: "NONE" };
  if (row.status === VerificationStatus.EXPIRED) return { eligible: false, reason: "EXPIRED", status: row.status };
  if (row.status !== VerificationStatus.VERIFIED) return { eligible: false, reason: "NOT_VERIFIED", status: row.status };
  if (row.nextReverifyAt && row.nextReverifyAt.getTime() <= now.getTime()) return { eligible: false, reason: "EXPIRED", status: row.status };
  if (row.verifiedProfession && currentProfession && row.verifiedProfession !== currentProfession) {
    return { eligible: false, reason: "PROFESSION_MISMATCH", status: row.status };
  }
  return { eligible: true, status: row.status };
}

export async function prescriberEligibility(db: Pick<PrismaClient, "clinicianVerification" | "user">, tenantId: string, userId: string): Promise<PrescriberEligibility> {
  const [row, user] = await Promise.all([
    db.clinicianVerification.findFirst({ where: { userId, tenantId }, select: { status: true, verifiedProfession: true, nextReverifyAt: true } }),
    db.user.findFirst({ where: { id: userId, tenantId }, select: { profession: true } }),
  ]);
  return assessPrescriber(row, user?.profession ?? null);
}

export async function erxGateMode(db: Pick<PrismaClient, "tenant">, tenantId: string): Promise<ErxPrescriberGate> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { erxRequireVerifiedPrescriber: true } });
  return t?.erxRequireVerifiedPrescriber ?? ErxPrescriberGate.OFF;
}

/**
 * Apply the gate for `prescriberUserId` (the clinician who signs / whose Rx is issued).
 * Returns the verification state to store on the snapshot and any non-blocking warnings.
 */
export const CREDENTIAL_RESTRICTED = "CREDENTIAL_RESTRICTED";

export async function applyPrescriberGate(
  deps: { prisma: PrismaClient; audit: Pick<AuditService, "recordEvent">; flags?: { isEnabled(tenantId: string, key: string): Promise<boolean> } },
  args: { tenantId: string; clinicId: string; encounterId: string; prescriberUserId: string; actorId: string; action: "SIGN" | "PRINT" | "SEND" | "HANDOFF" },
): Promise<{ verification: string; warnings: ErxWarning[] }> {
  const mode = await erxGateMode(deps.prisma, args.tenantId);
  const elig = await prescriberEligibility(deps.prisma, args.tenantId, args.prescriberUserId);
  const verification = elig.eligible ? "VERIFIED" : elig.status;
  // Wave 3 (clinic.onboarding_engine, OFF): a lapsed or rejected licence, or an invited clinician not verified yet, cannot prescribe (only this
  // capability, only this clinician), whatever the organisation's eRx gate setting. OFF: exactly today's gate.
  if (!elig.eligible && args.action === "SIGN" && typeof deps.flags?.isEnabled === "function" && (await deps.flags.isEnabled(args.tenantId, "clinic.onboarding_engine"))) {
    const r = await clinicianRestriction(deps.prisma, args.tenantId, args.prescriberUserId);
    if (r.restricted.includes("clinical.prescribe")) {
      throw new ForbiddenException({ message: "Your licence must be verified and in date to prescribe. Everything else in the visit still works.", errorCode: CREDENTIAL_RESTRICTED, reason: r.reason });
    }
  }
  if (elig.eligible || mode === ErxPrescriberGate.OFF) return { verification, warnings: [] };
  if (mode === ErxPrescriberGate.ENFORCE) {
    throw new ForbiddenException({
      message: "The prescribing clinician must be verified before signing or issuing a prescription",
      errorCode: PRACTITIONER_NOT_VERIFIED,
      reason: elig.reason,
    });
  }
  await deps.audit.recordEvent({
    tenantId: args.tenantId,
    actorId: args.actorId,
    clinicId: args.clinicId,
    action: "ERX_PRESCRIBER_NOT_VERIFIED_WARN",
    resource: "Encounter",
    resourceId: args.encounterId,
    metadata: { setting: ERX_GATE_SETTING_KEY, mode, step: args.action, prescriberUserId: args.prescriberUserId, reason: elig.reason, status: elig.status },
  });
  return { verification, warnings: [{ code: PRACTITIONER_NOT_VERIFIED, reason: elig.reason }] };
}
