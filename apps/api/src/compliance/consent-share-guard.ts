import { Prisma, RecordShareScope } from "@prisma/client";
import { OUTBOX_EVENT, OUTBOX_STATUS, OUTBOX_TARGET_KIOREX } from "../messaging/outbox-event-types";
import { isActiveShareGrant } from "../marketplace/record-share.scopes";

/**
 * G-P0-02: revocation takes effect immediately for downstream sharing.
 *
 * Outbox events that carry a patient's records to Kiorex (and on to Lab, Radiology or Pharmacy) are governed by a record-share scope.
 * Two guards, both always on (consent withdrawal is a safety control, never a flag, ADR-025):
 *   1. at revocation, in the same transaction, every queued (PENDING or FAILED) governed event for that patient and scope is set CANCELLED;
 *   2. at dispatch, a governed event whose patient no longer has an active grant for the scope is set CANCELLED and not sent
 *      (covers an event enqueued concurrently with the revocation).
 * Withdrawals (PrescriptionCancelled, LabOrderCancelled, RadiologyReferralCancelled, *Superseded, RECORD_SHARE_REVOKED) are NOT governed:
 * they must still reach the other product. CANCELLED is terminal: the dispatcher never picks it up and a manual retry refuses it.
 */
export const SHARE_SCOPE_EVENT_TYPES: Record<RecordShareScope, readonly string[]> = {
  [RecordShareScope.VISIT_SUMMARY]: [OUTBOX_EVENT.VISIT_SUMMARY_SHARED, OUTBOX_EVENT.CARE_PLAN_SUGGESTED],
  [RecordShareScope.PRESCRIPTIONS]: [OUTBOX_EVENT.PRESCRIPTION_SHARED, OUTBOX_EVENT.PRESCRIPTION_ISSUED],
  [RecordShareScope.LAB_RESULTS]: [OUTBOX_EVENT.LAB_ORDER_PLACED, OUTBOX_EVENT.LAB_ORDER_ISSUED],
  [RecordShareScope.RADIOLOGY_REFERRALS]: [OUTBOX_EVENT.RADIOLOGY_REFERRAL_ISSUED],
  [RecordShareScope.SHARE_WITH_OTHER_CLINICS]: [],
};

const TYPE_TO_SCOPE = new Map<string, RecordShareScope>(
  (Object.entries(SHARE_SCOPE_EVENT_TYPES) as [RecordShareScope, readonly string[]][]).flatMap(([scope, types]) => types.map((t) => [t, scope] as const)),
);

export const CONSENT_REVOKED_CANCEL_REASON = "CONSENT_REVOKED";

export function governingScopeOf(type: string): RecordShareScope | null {
  return TYPE_TO_SCOPE.get(type) ?? null;
}

/** The Clinic patient id an event is about: `patientId` (KX-11 shares) or `patientRef` (v2 hand-offs, the Clinic patient id). */
export function sharedPatientIdOf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const id = typeof p.patientId === "string" ? p.patientId : typeof p.patientRef === "string" ? p.patientRef : null;
  return id && id.trim() ? id : null;
}

type Tx = Pick<Prisma.TransactionClient, "outboxEvent">;

/** Guard 1: cancel queued governed events for one patient and scope. Returns how many were cancelled. */
export async function cancelQueuedSharesOnRevoke(tx: Tx, tenantId: string, patientId: string, scope: RecordShareScope): Promise<number> {
  const types = SHARE_SCOPE_EVENT_TYPES[scope];
  if (!types.length) return 0;
  const res = await tx.outboxEvent.updateMany({
    where: {
      tenantId,
      target: OUTBOX_TARGET_KIOREX,
      status: { in: [OUTBOX_STATUS.PENDING, OUTBOX_STATUS.FAILED] },
      type: { in: [...types] },
      OR: [{ payload: { path: ["patientId"], equals: patientId } }, { payload: { path: ["patientRef"], equals: patientId } }],
    },
    data: { status: OUTBOX_STATUS.CANCELLED },
  });
  return res.count;
}

type ShareReader = { patientRecordShareConsent: Pick<Prisma.TransactionClient["patientRecordShareConsent"], "findUnique"> };

/** Guard 2: true when the event may be sent (not governed, or the patient still has an active, same-tenant grant for its scope). */
export async function shareStillConsented(db: ShareReader, row: { tenantId: string; type: string; target: string; payload: unknown }): Promise<boolean> {
  if (row.target !== OUTBOX_TARGET_KIOREX) return true;
  const scope = governingScopeOf(row.type);
  if (!scope) return true;
  const patientId = sharedPatientIdOf(row.payload);
  if (!patientId) return false; // a governed share without a patient cannot be checked: fail closed
  const grant = await db.patientRecordShareConsent.findUnique({ where: { patientId_scope: { patientId, scope } } });
  return Boolean(grant && grant.tenantId === row.tenantId && isActiveShareGrant(grant));
}
