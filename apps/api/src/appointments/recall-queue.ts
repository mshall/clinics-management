/**
 * V5 Part 4 §20 Patient Recall Intelligence: pure ordering of follow-ups a clinician has already approved. It never creates a service,
 * never invents a follow-up, and never marks a patient as needing care. Only items with an explicit clinician approval and a due date are
 * considered; anything else is returned as `skipped` with a reason so a coordinator can see why it was not queued.
 */

export type FollowUpItem = {
  id: string;
  patientId: string;
  /** Set only when a clinician approved this follow-up. Marketing or revenue-driven items must leave this null. */
  approvedByClinicianId: string | null;
  dueOn: Date | null;
  /** Clinician-set urgency; the queue never raises it. */
  urgency: "ROUTINE" | "SOON" | "URGENT";
  /** Already booked, done, cancelled by the clinician, or the patient declined. */
  status: "OPEN" | "BOOKED" | "DONE" | "CANCELLED" | "DECLINED";
  /** Patient contact preference; null when unknown. A queue entry for a patient who opted out is skipped, not contacted. */
  contactAllowed: boolean | null;
  lastAttemptAt?: Date | null;
  attempts?: number;
};

export type QueueEntry = { id: string; patientId: string; daysOverdue: number; urgency: FollowUpItem["urgency"]; nextAction: "CONTACT" | "ESCALATE_TO_COORDINATOR" };
export type SkippedItem = { id: string; reason: "NOT_APPROVED" | "NO_DUE_DATE" | "NOT_OPEN" | "NOT_DUE_YET" | "CONTACT_NOT_ALLOWED" | "CONTACT_PREFERENCE_UNKNOWN" | "RECENTLY_ATTEMPTED" };

const DAY = 86_400_000;
const rank = { URGENT: 0, SOON: 1, ROUTINE: 2 } as const;

export function buildRecallQueue(
  items: readonly FollowUpItem[],
  now: Date,
  opts: { minHoursBetweenAttempts?: number; escalateAfterAttempts?: number } = {},
): { queue: QueueEntry[]; skipped: SkippedItem[] } {
  const gap = (opts.minHoursBetweenAttempts ?? 48) * 3_600_000;
  const escalateAt = opts.escalateAfterAttempts ?? 3;
  const queue: QueueEntry[] = [];
  const skipped: SkippedItem[] = [];
  for (const it of items) {
    if (it.status !== "OPEN") { skipped.push({ id: it.id, reason: "NOT_OPEN" }); continue; }
    if (!it.approvedByClinicianId) { skipped.push({ id: it.id, reason: "NOT_APPROVED" }); continue; }
    if (!it.dueOn) { skipped.push({ id: it.id, reason: "NO_DUE_DATE" }); continue; }
    if (it.dueOn.getTime() > now.getTime()) { skipped.push({ id: it.id, reason: "NOT_DUE_YET" }); continue; }
    if (it.contactAllowed === false) { skipped.push({ id: it.id, reason: "CONTACT_NOT_ALLOWED" }); continue; }
    if (it.contactAllowed === null) { skipped.push({ id: it.id, reason: "CONTACT_PREFERENCE_UNKNOWN" }); continue; }
    if (it.lastAttemptAt && now.getTime() - it.lastAttemptAt.getTime() < gap) { skipped.push({ id: it.id, reason: "RECENTLY_ATTEMPTED" }); continue; }
    queue.push({
      id: it.id,
      patientId: it.patientId,
      daysOverdue: Math.floor((now.getTime() - it.dueOn.getTime()) / DAY),
      urgency: it.urgency,
      nextAction: (it.attempts ?? 0) >= escalateAt ? "ESCALATE_TO_COORDINATOR" : "CONTACT",
    });
  }
  queue.sort((a, b) => rank[a.urgency] - rank[b.urgency] || b.daysOverdue - a.daysOverdue || a.id.localeCompare(b.id));
  return { queue, skipped };
}
