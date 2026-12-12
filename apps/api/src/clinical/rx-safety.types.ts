export type RxSafetySeverity = "minor" | "moderate" | "major" | "contraindicated" | "info";

export type RxSafetyAlertKind = "allergy" | "interaction" | "duplication" | "unavailable" | "recall" | "restricted";

export type RxCheckItemInput = {
  drugName: string;
  drugProductId?: string | null;
};

export type RxSafetyAlert = {
  kind: RxSafetyAlertKind;
  severity: RxSafetySeverity;
  messageEn: string;
  messageAr: string;
  requiresOverride: boolean;
  itemIndex?: number;
  relatedItemIndex?: number;
  ruleId?: string;
  /** WP3: a hard stop blocks saving and is never overridable. Only set when CLINICAL_SAFETY_V2_ENABLED. */
  hardStop?: boolean;
  /** WP3: regulatory origin (non-overridable by anyone). */
  regulatory?: boolean;
};

export type RxSafetyCheckResult = {
  alerts: RxSafetyAlert[];
  hasUnverifiedItems: boolean;
  /** WP3: UNKNOWN when any item could not be checked; never read UNKNOWN as "no interactions". */
  outcome?: "BLOCKED" | "ALERTS" | "UNKNOWN" | "NO_ALERTS_FOUND";
};