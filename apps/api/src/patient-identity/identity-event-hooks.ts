import type { IdentityMatchCandidate, IdentityMatchResponse } from "./identity-match.service";
import type { IdentityEventsService } from "./identity-events.service";

/** Closed codes for ConflictDetected: only these strong identifier attributes can disagree. With no disagreeing strong identifier the engine only reports CONFLICT for agreeing name and date of birth, coded NAME_DOB_AGREE_NO_STRONG_IDENTIFIER. */
const CONFLICT_CODE: Record<string, string> = {
  nationalId: "NATIONAL_ID_DISAGREE",
  passport: "PASSPORT_DISAGREE",
  externalId: "EXTERNAL_ID_DISAGREE",
  mrn: "MRN_DISAGREE",
};

export function conflictCodesOf(c: Pick<IdentityMatchCandidate, "reasons">): string[] {
  const codes = new Set<string>();
  for (const r of c.reasons) if (r.result === "disagree" && CONFLICT_CODE[r.attribute]) codes.add(CONFLICT_CODE[r.attribute]!);
  return [...codes];
}

export const roundScore = (n: number): number => Math.round(n * 100) / 100;

export type MatchEventPlan =
  | { kind: "matched"; candidatePatientId: string; outcome: string; score: number }
  | { kind: "conflict"; candidatePatientId: string; conflictCodes: string[] };

/**
 * Pure planning of the match events for one patient: one Matched per distinct candidate (VERIFIED_EXISTING or POSSIBLE_MATCH only),
 * one ConflictDetected per distinct candidate whose outcome is CONFLICT. The patient itself is never its own candidate.
 */
export function planMatchEvents(patientId: string, res: Pick<IdentityMatchResponse, "candidates"> | null | undefined): MatchEventPlan[] {
  const out: MatchEventPlan[] = [];
  const seen = new Set<string>();
  for (const c of res?.candidates ?? []) {
    if (c.patientId === patientId || seen.has(c.patientId)) continue;
    seen.add(c.patientId);
    if (c.outcome === "VERIFIED_EXISTING" || c.outcome === "POSSIBLE_MATCH") out.push({ kind: "matched", candidatePatientId: c.patientId, outcome: c.outcome, score: roundScore(c.score) });
    else if (c.outcome === "CONFLICT") out.push({ kind: "conflict", candidatePatientId: c.patientId, conflictCodes: conflictCodesOf(c).length ? conflictCodesOf(c) : ["NAME_DOB_AGREE_NO_STRONG_IDENTIFIER"] });
  }
  return out;
}

type Ctx = { tenantId: string; clinicId?: string | null; actorId?: string | null };

/** Emits the planned match events. IdentityEventsService.emit never throws; this wrapper also swallows planning errors. */
export async function emitMatchEvents(events: IdentityEventsService | undefined, ctx: Ctx, patientId: string, res: Pick<IdentityMatchResponse, "candidates"> | null | undefined): Promise<void> {
  if (!events) return;
  try {
    for (const p of planMatchEvents(patientId, res)) {
      if (p.kind === "matched") await events.emit("PatientIdentityMatched", { ...ctx, resourceId: patientId }, { patientId, candidatePatientId: p.candidatePatientId, outcome: p.outcome, score: p.score });
      else await events.emit("PatientIdentityConflictDetected", { ...ctx, resourceId: patientId }, { patientId, otherPatientId: p.candidatePatientId, conflictCodes: p.conflictCodes });
    }
  } catch { /* never into the caller */ }
}

/** Profile field NAMES a PatientProfileUpdated may carry (never values). */
const PROFILE_FIELDS = ["firstNameEn", "lastNameEn", "firstNameAr", "lastNameAr", "dob", "gender", "phone", "email", "nationalId", "homeBranchId", "isVip", "needsChaperone", "acquisitionChannel", "acquisitionReferralName", "acquisitionOtherDetail"] as const;

const norm = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? "" : String(v).trim());

/** Names of the submitted profile fields whose value differs from the stored row (values are compared here, never emitted). */
export function changedProfileFields(dto: Record<string, unknown>, existing: Record<string, unknown>): string[] {
  return PROFILE_FIELDS.filter((f) => dto[f] !== undefined && norm(dto[f]) !== norm(existing[f]));
}
