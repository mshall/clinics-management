/**
 * L-P1-1 follow-up: an electronic lab order placed from a telehealth visit. The order is the same object as an in-person one (same snapshot, prescriber gate, patient consent,
 * restricted-test policy, duplicates, amend and cancel); this rule only decides whether the VISIT allows an order now. Fail-closed: anything missing is a refusal.
 */
export const TELEHEALTH_ORDER_WINDOW_HOURS = 72;

export type TelehealthVisitFacts = {
  sessionStatus: "SCHEDULED" | "WAITING" | "ACTIVE" | "ENDED" | "CANCELLED" | "MISSED";
  attendedAt: Date | null;
  endedAt: Date | null;
  clinicianUserId: string;
};

export type TelehealthVerdict = { ok: true } | { ok: false; code: "LAB_TELEHEALTH_VISIT_NOT_HELD" | "LAB_TELEHEALTH_NOT_VISIT_DOCTOR"; message: string };

/** Only the doctor of the visit (or a supervisor) orders, and only for a visit that took place: live, or ended after both sides attended within the window. */
export function assessTelehealthVisit(f: TelehealthVisitFacts, actorUserId: string, actorIsSupervisor: boolean, now: Date = new Date()): TelehealthVerdict {
  if (!actorIsSupervisor && f.clinicianUserId !== actorUserId) {
    return { ok: false, code: "LAB_TELEHEALTH_NOT_VISIT_DOCTOR", message: "Only the doctor of this video visit (or a supervisor) can order laboratory tests from it" };
  }
  if (f.sessionStatus === "ACTIVE") return { ok: true };
  if (f.sessionStatus === "ENDED" && f.attendedAt && f.endedAt && now.getTime() - f.endedAt.getTime() <= TELEHEALTH_ORDER_WINDOW_HOURS * 3_600_000 && now.getTime() >= f.endedAt.getTime()) return { ok: true };
  return { ok: false, code: "LAB_TELEHEALTH_VISIT_NOT_HELD", message: `Lab orders can be placed during the video visit, or up to ${TELEHEALTH_ORDER_WINDOW_HOURS} hours after a visit both sides attended` };
}
