import { VerificationStatus, type PrismaClient } from "@prisma/client";

/** Wave 3: the clinical capabilities a credential gap restricts, for ONE clinician (never the organisation, never scheduling, notes or billing). */
export const CREDENTIAL_LED_CAPABILITIES = ["clinical.prescribe", "marketplace.listing"] as const;
export type CredentialRestriction = { restricted: readonly string[]; reason: "LICENCE_LAPSED" | "LICENCE_REJECTED" | "INVITED_NOT_VERIFIED" | null };

/**
 * Read only, from the existing PRVER state (no new state): a clinician whose licence lapsed (EXPIRED, or past re-verification) or was rejected, or who
 * joined by invitation and is not verified yet, cannot prescribe or be listed; everything else keeps working. The caller applies it only while
 * clinic.onboarding_engine is ON.
 */
export async function clinicianRestriction(db: Pick<PrismaClient, "clinicianVerification" | "invitation">, tenantId: string, userId: string, now = new Date()): Promise<CredentialRestriction> {
  const v = await db.clinicianVerification.findFirst({ where: { tenantId, userId }, select: { status: true, nextReverifyAt: true } });
  if (v?.status === VerificationStatus.VERIFIED && !(v.nextReverifyAt && v.nextReverifyAt.getTime() <= now.getTime())) return { restricted: [], reason: null };
  if (v?.status === VerificationStatus.EXPIRED || (v?.status === VerificationStatus.VERIFIED && v.nextReverifyAt)) return { restricted: CREDENTIAL_LED_CAPABILITIES, reason: "LICENCE_LAPSED" };
  if (v?.status === VerificationStatus.REJECTED) return { restricted: CREDENTIAL_LED_CAPABILITIES, reason: "LICENCE_REJECTED" };
  const invited = await db.invitation.findFirst({ where: { tenantId, acceptedUserId: userId }, select: { id: true } });
  if (invited) return { restricted: CREDENTIAL_LED_CAPABILITIES, reason: "INVITED_NOT_VERIFIED" };
  return { restricted: [], reason: null }; // an existing clinician who was never invited keeps today's eRx gate setting
}
