/**
 * WP6 (UX-01): pure rules for the doctor's digital-trust workspace. No React, no I/O.
 * Everything here fails closed: an unknown status is never shown as good, an unknown certificate is never "valid",
 * nothing is pre-selected, no dose is ever defaulted, and nothing signs by itself.
 * Evidence: FIXTURE_TESTED (node tests). The screens that use this are OFF behind VITE_RX_DOCTOR_WORKSPACE_V2.
 */

/** Build-time flag (default OFF). The server flags (ERX_DOCTOR_SIGNING, ERX_LIFECYCLE_V2, CLINICAL_SAFETY_V2_ENABLED) still decide what the API will do. */
export function rxWorkspaceV2Enabled(env: Record<string, string | undefined> | undefined): boolean {
  return env?.VITE_RX_DOCTOR_WORKSPACE_V2 === "true";
}

export type Lang = "ar" | "en";
export function langOf(language: string | undefined): Lang {
  return (language ?? "").toLowerCase().startsWith("ar") ? "ar" : "en";
}

/* ---------- signing and certificate status (WP2 services) ---------- */

export const SIGNING_STATES = ["NOT_STARTED", "SIGNATURE_PENDING", "AUTHORISATION_REQUIRED", "SIGNED", "SIGNATURE_FAILED", "OUTCOME_UNKNOWN", "EXPIRED"] as const;
export type SigningState = (typeof SIGNING_STATES)[number];
export function toSigningState(v: unknown): SigningState {
  return (SIGNING_STATES as readonly string[]).includes(v as string) ? (v as SigningState) : "OUTCOME_UNKNOWN";
}

export const ENROLMENT_STATES = ["NONE", "PENDING", "ACTIVE", "REVOKED", "EXPIRED"] as const;
export type EnrolmentState = (typeof ENROLMENT_STATES)[number];
export function toEnrolmentState(v: unknown): EnrolmentState | "UNKNOWN" {
  return (ENROLMENT_STATES as readonly string[]).includes(v as string) ? (v as EnrolmentState) : "UNKNOWN";
}

export type CertificateExpiryLevel = "UNKNOWN" | "EXPIRED" | "CRITICAL" | "WARNING" | "OK";
/** 7 days or less is critical, 30 days or less is a warning. A missing or unreadable date is UNKNOWN, never OK. */
export function certificateExpiryLevel(expiresAt: string | null | undefined, now: Date): { level: CertificateExpiryLevel; daysLeft: number | null } {
  if (!expiresAt) return { level: "UNKNOWN", daysLeft: null };
  const t = Date.parse(expiresAt);
  if (!Number.isFinite(t)) return { level: "UNKNOWN", daysLeft: null };
  const days = Math.floor((t - now.getTime()) / 86_400_000);
  if (t <= now.getTime()) return { level: "EXPIRED", daysLeft: Math.min(days, 0) };
  if (days <= 7) return { level: "CRITICAL", daysLeft: days };
  if (days <= 30) return { level: "WARNING", daysLeft: days };
  return { level: "OK", daysLeft: days };
}

export type SigningStatusDto = {
  signing: SigningState;
  enrolment: EnrolmentState | "UNKNOWN";
  certificateExpiresAt: string | null;
};

/** The sign action is offered only when the doctor is enrolled with a certificate that is not expired, and nothing is already in flight. The click is always the doctor's own (no auto-sign). */
export function canRequestSignature(s: SigningStatusDto, now: Date): boolean {
  if (s.enrolment !== "ACTIVE") return false;
  const { level } = certificateExpiryLevel(s.certificateExpiresAt, now);
  if (level === "EXPIRED" || level === "UNKNOWN") return false;
  return s.signing === "NOT_STARTED" || s.signing === "SIGNATURE_FAILED" || s.signing === "EXPIRED";
}

/* ---------- alerts: the WP3 severity model ---------- */

export const ALERT_SEVERITIES = ["INFORMATIONAL", "LOW", "MODERATE", "HIGH", "CRITICAL"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export type AlertMode = "HARD_STOP" | "SOFT_ALERT";
export type AlertOrigin = "CLINICAL" | "REGULATORY";
export type AlertOutcome = "ALERTS" | "NONE_FOUND" | "UNKNOWN";
export const MIN_OVERRIDE_JUSTIFICATION = 15;

export type ClinicalAlertDto = {
  id: string;
  type: string;
  severity: AlertSeverity;
  mode: AlertMode;
  origin: AlertOrigin;
  messageEn: string;
  messageAr: string;
  kbVersion: string | null;
  reviewStatus: string | null;
};

export function toSeverity(v: unknown): AlertSeverity {
  return (ALERT_SEVERITIES as readonly string[]).includes(v as string) ? (v as AlertSeverity) : "MODERATE";
}

/** Same rule as the server (clinical-alert-model.ts overrideDenial); the server stays the authority, this only decides which controls to show. */
export function overrideDenial(a: Pick<ClinicalAlertDto, "mode" | "origin">, role: string, justification: string): "REGULATORY" | "HARD_STOP" | "ROLE" | "JUSTIFICATION" | null {
  if (a.origin === "REGULATORY") return "REGULATORY";
  if (a.mode === "HARD_STOP") return "HARD_STOP";
  if (role !== "PHYSICIAN") return "ROLE";
  if (justification.trim().length < MIN_OVERRIDE_JUSTIFICATION) return "JUSTIFICATION";
  return null;
}
export function overridable(a: Pick<ClinicalAlertDto, "mode" | "origin">): boolean {
  return a.origin === "CLINICAL" && a.mode === "SOFT_ALERT";
}
export const OVERRIDE_RESPONSES = ["OVERRIDE", "ACCEPT_ALERT", "CHANGE_PRESCRIPTION", "CANCEL"] as const;
export type OverrideResponse = (typeof OVERRIDE_RESPONSES)[number];

/** The prescription can move on only when every alert has an answer and no stop is open. Absence of data (UNKNOWN) never counts as "clear". */
export function alertsClearToProceed(outcome: AlertOutcome, alerts: ClinicalAlertDto[], resolved: ReadonlySet<string>): boolean {
  if (outcome === "UNKNOWN") return false;
  // a hard stop or regulatory stop that is still present can only go away by changing the prescription, never by an answer
  return alerts.every((x) => resolved.has(x.id) && overridable(x));
}

/* ---------- revoke and replace (WP2 revocation service) ---------- */

export const REVOKE_REASON_CODES = ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "SAFETY", "OTHER"] as const;
export type RevokeReasonCode = (typeof REVOKE_REASON_CODES)[number];
export type RevokeMode = "REVOKE" | "REPLACE";
export function revokeFormValid(code: RevokeReasonCode | null, reason: string, confirmed: boolean): boolean {
  const n = reason.trim().length;
  return code !== null && n >= 3 && n <= 500 && confirmed;
}
/** Only the closed code travels to the pharmacy and the patient; the free text stays in the clinic record (same rule as cancel). */
export function revokeBody(mode: RevokeMode, code: RevokeReasonCode, reason: string): { mode: RevokeMode; reasonCode: RevokeReasonCode; reason: string } {
  return { mode, reasonCode: code, reason: reason.trim() };
}

/* ---------- pharmacy clarification inbox (WP5) ---------- */

export type ClarificationStatus = "OPEN" | "ANSWERED" | "CLOSED";
export type ClarificationDto = { id: string; status: ClarificationStatus; topic: string; askedAt: string; lineIndex: number | null; question: string; answer: string | null };
export function openClarifications(list: readonly ClarificationDto[]): ClarificationDto[] {
  return list.filter((c) => c.status === "OPEN").sort((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt));
}
export function clarificationAnswerValid(answer: string): boolean {
  const n = answer.trim().length;
  return n >= 3 && n <= 1000;
}

/* ---------- governed favourites and templates ---------- */

export type TemplateGovernance = "APPROVED" | "DRAFT" | "RETIRED" | "UNREVIEWED";
export type RxTemplateDto = { id: string; name: string; nameAr: string | null; governance: TemplateGovernance; approvedBy: string | null; version: number; lines: { drugName: string }[] };
/** Only a template with an approved status AND a named approver can be applied. Anything else is listed as unavailable with its reason. */
export function templateUsable(t: RxTemplateDto): boolean {
  return t.governance === "APPROVED" && Boolean(t.approvedBy) && t.lines.length > 0;
}
export type FavouriteDto = { id: string; drugName: string };
/**
 * A favourite or template line stands for a medication choice only. Applying it never carries a dose, frequency, duration or quantity:
 * the doctor enters the structured dose themselves, so no unsafe default can reach a prescription.
 */
export function applyDraftLine(line: { drugName: string }): { drugName: string; dosage: ""; frequency: ""; duration: ""; quantity: "" } {
  return { drugName: line.drugName, dosage: "", frequency: "", duration: "", quantity: "" };
}
