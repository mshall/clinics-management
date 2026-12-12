// WP3 (e-Prescription / Digital Trust CS-02..CS-04, PH-08). Pure model for clinical safety alert evidence in Clinic.
// Mirrors the contract of the workspace engine platform/engines/safety-rules.ts (separate repo, so mirrored not imported).
// Rule data is SYNTHETIC and UNREVIEWED (Gate C is a human clinical review). Everything that uses this is behind CLINICAL_SAFETY_V2_ENABLED (default OFF).
import type { RxSafetyAlert, RxSafetySeverity } from "./rx-safety.types";

export const ALERT_SEVERITIES = ["INFORMATIONAL", "LOW", "MODERATE", "HIGH", "CRITICAL"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export type AlertMode = "HARD_STOP" | "SOFT_ALERT";
export type AlertOrigin = "CLINICAL" | "REGULATORY";
export type ClinicianResponse = "OVERRIDE" | "ACCEPT_ALERT" | "CHANGE_PRESCRIPTION" | "CANCEL";
export type ResolutionStatus = "OPEN" | "ACCEPTED" | "OVERRIDDEN" | "PRESCRIPTION_CHANGED" | "CANCELLED";

export const SYNTHETIC_KNOWLEDGE_SOURCE = { sourceId: "clinic-default-catalog-synthetic", kbVersion: "synthetic-0", reviewStatus: "UNREVIEWED" } as const;
export const MIN_OVERRIDE_JUSTIFICATION = 15;
/** Only a licensed prescriber role may record an override. */
export const OVERRIDE_ROLES: readonly string[] = ["PHYSICIAN"];

export function safetyV2Enabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.CLINICAL_SAFETY_V2_ENABLED === "true";
}

const SEVERITY_MAP: Record<RxSafetySeverity, AlertSeverity> = {
  info: "INFORMATIONAL", minor: "LOW", moderate: "MODERATE", major: "HIGH", contraindicated: "CRITICAL",
};
export function mapSeverity(s: RxSafetySeverity): AlertSeverity { return SEVERITY_MAP[s] ?? "MODERATE"; }

export type AlertTypeName =
  | "INTERACTION" | "ALLERGY" | "DUPLICATE_INGREDIENT" | "RECALL" | "CONTROLLED_RESTRICTION" | "DATA_UNAVAILABLE";

export function mapAlertType(a: RxSafetyAlert): AlertTypeName {
  switch (a.kind) {
    case "allergy": return "ALLERGY";
    case "interaction": return "INTERACTION";
    case "duplication": return "DUPLICATE_INGREDIENT";
    case "recall": return "RECALL";
    case "restricted": return "CONTROLLED_RESTRICTION";
    default: return "DATA_UNAVAILABLE";
  }
}

export type AlertEventDraft = {
  alertType: AlertTypeName; severity: AlertSeverity; mode: AlertMode; origin: AlertOrigin;
  knowledgeSourceId: string; kbVersion: string; ruleSetReviewStatus: string; ruleId: string | null; trigger: Record<string, string | number | boolean>;
};

/** UNKNOWN data is never INFORMATIONAL: it is at least MODERATE so it cannot read as "nothing found". */
export function toAlertEventDraft(a: RxSafetyAlert, items: { drugName: string }[]): AlertEventDraft {
  const type = mapAlertType(a);
  let severity = mapSeverity(a.severity);
  if (type === "DATA_UNAVAILABLE" && severity === "INFORMATIONAL") severity = "MODERATE";
  const trigger: Record<string, string | number | boolean> = {};
  if (a.itemIndex !== undefined && items[a.itemIndex]) trigger.drugName = items[a.itemIndex]!.drugName;
  if (a.relatedItemIndex !== undefined && items[a.relatedItemIndex]) trigger.relatedDrugName = items[a.relatedItemIndex]!.drugName;
  return {
    alertType: type, severity, mode: a.hardStop ? "HARD_STOP" : "SOFT_ALERT", origin: a.regulatory ? "REGULATORY" : "CLINICAL",
    knowledgeSourceId: SYNTHETIC_KNOWLEDGE_SOURCE.sourceId, kbVersion: SYNTHETIC_KNOWLEDGE_SOURCE.kbVersion,
    ruleSetReviewStatus: SYNTHETIC_KNOWLEDGE_SOURCE.reviewStatus, ruleId: a.ruleId ?? null, trigger,
  };
}

export function overrideDenial(draft: Pick<AlertEventDraft, "mode" | "origin">, role: string, justification: string): string | null {
  if (draft.origin === "REGULATORY") return "regulatory stop: no override by anyone";
  if (draft.mode === "HARD_STOP") return "hard stop: not overridable";
  if (!OVERRIDE_ROLES.includes(role)) return "only a prescriber may override a safety alert";
  if (justification.trim().length < MIN_OVERRIDE_JUSTIFICATION) return `override needs a justification of at least ${MIN_OVERRIDE_JUSTIFICATION} characters`;
  return null;
}

/** Medication class (PH-08). Anything the data does not clearly place in the ordinary flow is not ordinary. */
export type ProductClassInput = { medicationClass?: string | null; controlledSchedule?: string | null };
const ORDINARY = new Set(["ORDINARY", "PRESCRIPTION_ONLY"]);
const NOT_SCHEDULED = new Set(["", "none", "n/a", "na", "not scheduled", "non-controlled", "no"]);
export function classifyProduct(p: ProductClassInput): { cls: string; ordinary: boolean; known: boolean } {
  const sched = (p.controlledSchedule ?? "").trim().toLowerCase();
  if (!NOT_SCHEDULED.has(sched)) return { cls: "CONTROLLED", ordinary: false, known: true };
  const c = (p.medicationClass ?? "").trim().toUpperCase();
  if (!c) return { cls: "UNKNOWN", ordinary: false, known: false };
  return { cls: c, ordinary: ORDINARY.has(c), known: true };
}
