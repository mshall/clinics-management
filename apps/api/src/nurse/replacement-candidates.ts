/**
 * V5 Part 9 (Nurse §90 credential-aware assignment, §92 emergency staff replacement): pure ranking of replacement candidates for a visit
 * that lost its clinician (cancellation, no-show, credential change). No database, no clock, no I/O, so it is easy to test and safe to
 * call from a service later. It does NOT assign anyone: a coordinator accepts a candidate, and the existing assignment service still
 * applies its own checks (shift overlap lock, gender restriction, scope of practice).
 *
 * Clinical eligibility is a hard constraint (V5 §90): an ineligible person is never ranked, whatever the cost or travel saving.
 * Unknown facts are reported as `unknown`, never treated as eligible.
 */

export type ReplacementVisit = {
  visitId: string;
  startsAt: Date;
  endsAt: Date;
  /** Skills the care plan requires, e.g. "wound_care", "iv_therapy". Empty means no specific skill. */
  requiredSkills: readonly string[];
  /** The clinician who is no longer available; never offered back. */
  excludedClinicianId: string;
  /** The patient's usual clinician, if any (continuity of care). */
  preferredClinicianId?: string | null;
  /** If the patient or the care plan restricts the clinician's gender. */
  requiredGender?: "M" | "F" | null;
  /** Straight-line or routed minutes from a candidate's previous stop; supplied by the caller. */
  travelMinutesByClinician?: Readonly<Record<string, number>>;
};

export type ReplacementCandidate = {
  clinicianId: string;
  /** Licence or registration valid-until; null means the record is missing (treated as ineligible, reason LICENCE_UNKNOWN). */
  licenceValidUntil: Date | null;
  skills: readonly string[];
  gender?: "M" | "F" | null;
  /** Existing bookings or shifts that block time, as half-open [start, end) intervals. */
  busy: ReadonlyArray<{ start: Date; end: Date }>;
  /** Minutes already worked in the rolling window the caller defines, and the allowed maximum. */
  minutesWorkedInWindow?: number;
  maxMinutesInWindow?: number;
  /** Has the clinician visited this patient before. */
  visitedPatientBefore?: boolean;
  active: boolean;
};

export type RejectionCode =
  | "EXCLUDED"
  | "INACTIVE"
  | "LICENCE_UNKNOWN"
  | "LICENCE_EXPIRED"
  | "MISSING_SKILL"
  | "GENDER_RESTRICTED"
  | "TIME_CONFLICT"
  | "WORKING_HOURS_EXCEEDED";

export type RankedCandidate = {
  clinicianId: string;
  score: number;
  reasons: string[];
  travelMinutes: number | "unknown";
};

export type RejectedCandidate = { clinicianId: string; codes: RejectionCode[] };

export type ReplacementResult = {
  ranked: RankedCandidate[];
  rejected: RejectedCandidate[];
  /** True when nobody is eligible; the caller must escalate to a human coordinator and keep the visit visibly uncovered. */
  uncovered: boolean;
};

const overlaps = (a: { start: Date; end: Date }, b: { start: Date; end: Date }) => a.start < b.end && b.start < a.end;

export function eligibilityCodes(visit: ReplacementVisit, c: ReplacementCandidate): RejectionCode[] {
  const codes: RejectionCode[] = [];
  if (c.clinicianId === visit.excludedClinicianId) codes.push("EXCLUDED");
  if (!c.active) codes.push("INACTIVE");
  if (c.licenceValidUntil === null) codes.push("LICENCE_UNKNOWN");
  // The licence must cover the whole visit, not just its start.
  else if (c.licenceValidUntil.getTime() < visit.endsAt.getTime()) codes.push("LICENCE_EXPIRED");
  if (visit.requiredSkills.some((s) => !c.skills.includes(s))) codes.push("MISSING_SKILL");
  if (visit.requiredGender && c.gender !== visit.requiredGender) codes.push("GENDER_RESTRICTED");
  const slot = { start: visit.startsAt, end: visit.endsAt };
  if (c.busy.some((b) => overlaps(b, slot))) codes.push("TIME_CONFLICT");
  if (c.maxMinutesInWindow !== undefined) {
    const add = Math.round((visit.endsAt.getTime() - visit.startsAt.getTime()) / 60000);
    if ((c.minutesWorkedInWindow ?? 0) + add > c.maxMinutesInWindow) codes.push("WORKING_HOURS_EXCEEDED");
  }
  return codes;
}

/**
 * Score only orders candidates who are already eligible. Continuity of care weighs most, then prior familiarity with the patient,
 * then shorter travel, then lower load. The weights are a starting policy a clinical lead can tune; they cannot make anyone eligible.
 */
export function rankReplacementCandidates(visit: ReplacementVisit, candidates: readonly ReplacementCandidate[]): ReplacementResult {
  const ranked: RankedCandidate[] = [];
  const rejected: RejectedCandidate[] = [];
  for (const c of candidates) {
    const codes = eligibilityCodes(visit, c);
    if (codes.length > 0) {
      rejected.push({ clinicianId: c.clinicianId, codes });
      continue;
    }
    const reasons: string[] = [];
    let score = 0;
    if (visit.preferredClinicianId && c.clinicianId === visit.preferredClinicianId) {
      score += 100;
      reasons.push("usual clinician for this patient");
    } else if (c.visitedPatientBefore) {
      score += 40;
      reasons.push("has visited this patient before");
    }
    const travel = visit.travelMinutesByClinician?.[c.clinicianId];
    if (travel === undefined) reasons.push("travel time not provided");
    else score += Math.max(0, 30 - Math.min(30, travel));
    if (c.maxMinutesInWindow !== undefined && c.maxMinutesInWindow > 0) {
      const load = (c.minutesWorkedInWindow ?? 0) / c.maxMinutesInWindow;
      score += Math.round((1 - Math.min(1, load)) * 10);
    }
    ranked.push({ clinicianId: c.clinicianId, score, reasons, travelMinutes: travel === undefined ? "unknown" : travel });
  }
  // Stable and deterministic: score desc, then id so equal scores never flip between runs.
  ranked.sort((a, b) => b.score - a.score || a.clinicianId.localeCompare(b.clinicianId));
  return { ranked, rejected, uncovered: ranked.length === 0 };
}
