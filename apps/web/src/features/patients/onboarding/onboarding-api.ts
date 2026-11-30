import { apiGet, apiPost } from "@/lib/http";
import type { MatchCandidate, MatchOutcome } from "../identity/identity-api";

export const FLAG_KIOSK = "patients.kiosk";
export const FLAG_OFFLINE_DRAFTS = "patients.offline_drafts";

// ----------------------------------------------------------------------------------------------------------------------------- passport
export type PassportFieldKey = "name" | "dob" | "sex" | "phone" | "nationalIdLast4" | "nationalIdFull";
export type PassportDraft = {
  nameAr?: string; nameEn?: string; firstNameAr?: string; lastNameAr?: string; firstNameEn?: string; lastNameEn?: string;
  dob?: string; gender?: "M" | "F"; phone?: string; nationalIdLast4?: string; nationalId?: string;
};
export type PassportPending = { approvalRef: string; status: "PENDING_PATIENT_APPROVAL"; expiresAt: string; pollAfterSeconds: number };
export type PassportReleased = {
  approvalRef: string;
  status: "RELEASED";
  expiresAt: string;
  grantedFields: string[];
  notGrantedFields: string[];
  match: { outcome: MatchOutcome; candidates: MatchCandidate[]; refAlreadyLinked: boolean; refOutOfScope: boolean };
  draft: PassportDraft;
  missingForCreate: string[];
  autoActions: "NONE";
};
export type PassportEnded = { approvalRef: string; status: "DENIED" | "EXPIRED" | "REVOKED" | "FAILED" | "CONFIRMED"; outcome?: string | null; patientId?: string | null };
export type PassportResult = PassportPending | PassportReleased | PassportEnded;

export type PassportWorkflow = "registration" | "check_in" | "lookup";
export const redeemPassport = (token: string, workflow: PassportWorkflow, clinicId?: string) =>
  apiPost<PassportResult>("/api/v1/patients/passport/redeem", { token, workflow, ...(clinicId ? { clinicId } : {}) });
export const pollPassport = (approvalRef: string) => apiGet<PassportResult>(`/api/v1/patients/passport/approvals/${encodeURIComponent(approvalRef)}`);
export type PassportOverrides = { firstNameEn?: string; lastNameEn?: string; firstNameAr?: string; lastNameAr?: string; phone?: string; gender?: "M" | "F"; homeBranchId?: string };
export const confirmPassport = (body: { approvalRef: string; action: "create" | "link"; patientId?: string; overrides?: PassportOverrides }) =>
  apiPost<{ approvalRef: string; status: "CONFIRMED"; action: "create" | "link"; patientId: string; created: boolean }>("/api/v1/patients/passport/confirm", body);

// ------------------------------------------------------------------------------------------------------------------------------ kiosk (staff)
export type KioskSessionRow = { id: string; clinicId: string; label: string | null; status: "ACTIVE" | "REVOKED" | "EXPIRED"; expiresAt: string; createdAt: string };
export type KioskSessionCreated = KioskSessionRow & { token: string; url: string };
export const listKioskSessions = (clinicId?: string) => apiGet<{ items: KioskSessionRow[] }>(`/api/v1/kiosk/sessions${clinicId ? `?clinicId=${encodeURIComponent(clinicId)}` : ""}`);
export const createKioskSession = (clinicId: string, hours?: number) => apiPost<KioskSessionCreated>("/api/v1/kiosk/sessions", { clinicId, ...(hours ? { hours } : {}) });
export const revokeKioskSession = (id: string) => apiPost<KioskSessionRow>(`/api/v1/kiosk/sessions/${encodeURIComponent(id)}/revoke`, {});
export type KioskPending = { pendingCount: number; items: Array<{ id: string; clinicId: string; queueNumber: number | null; queueRef: string; createdAt: string; intent: string }> };
export const getKioskPending = () => apiGet<KioskPending>("/api/v1/kiosk/pending");

// ------------------------------------------------------------------------------------------------------------------------------ emergency
export type EmergencyCreated = { id: string; mrn: string; isEmergency: true; profileComplete: false; gender: string; approxAgeYears: number | null; homeBranchId: string | null; createdAt: string };
export const registerEmergency = (body: { gender?: "M" | "F" | "UNKNOWN"; approxAgeYears?: number; homeBranchId?: string }) => apiPost<EmergencyCreated>("/api/v1/patients/emergency", body);
export type EmergencyRow = { id: string; mrn: string; gender: string; approxAgeYears: number | null; homeBranchId: string | null; createdAt: string; encounters: number; appointments: number };
export const listEmergency = () => apiGet<{ items: EmergencyRow[]; total: number }>("/api/v1/patients/emergency/reconciliation");
export const linkEmergency = (id: string, patientId: string) => apiPost<{ ok: true; patientId: string }>(`/api/v1/patients/emergency/${encodeURIComponent(id)}/link`, { patientId });
