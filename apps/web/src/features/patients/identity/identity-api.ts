import { apiGet, apiPost, apiPostFormData } from "@/lib/http";

export const FLAG_IDENTITY_MATCH = "patients.identity_match";
export const FLAG_SELF_REGISTRATION = "patients.self_registration";
export const FLAG_VOICE_DRAFT = "patients.voice_draft";
export const FLAG_ID_OCR_DRAFT = "patients.id_ocr_draft";

export type MatchOutcome = "VERIFIED_EXISTING" | "POSSIBLE_MATCH" | "CONFLICT" | "NO_MATCH" | "INSUFFICIENT_INFO";

export type MatchCandidate = {
  patientId: string;
  mrn: string;
  fullNameEn: string;
  fullNameAr: string | null;
  birthYear: number | null;
  sex: string;
  nationalIdMasked: string | null;
  phoneMasked: string | null;
  outcome: MatchOutcome;
  score: number;
  reasons: Array<{ attribute: string; result: "agree" | "disagree" | "partial" | "missing"; similarity?: number }>;
};

export type MatchResponse = {
  outcome: MatchOutcome;
  sufficient: boolean;
  candidates: MatchCandidate[];
  ignoredFields: string[];
  formatCheckOnly: true;
};

export type MatchQuery = {
  nationalId?: string;
  phone?: string;
  nameAr?: string;
  nameEn?: string;
  dob?: string;
  approxAgeYears?: number;
  sex?: "male" | "female";
};

export const postMatch = (q: MatchQuery) => apiPost<MatchResponse>("/api/v1/patients/identity/match", q);

export type Extracted<T> = { value: T; confidence: number; uncertain: boolean };

export type VoiceDraft = {
  source: "VOICE_TRANSCRIPT_UNCONFIRMED";
  reviewRequired: true;
  draft: {
    nameAr: Extracted<string> | null;
    nameEn: Extracted<string> | null;
    approxAgeYears: Extracted<number> | null;
    sex: Extracted<"male" | "female"> | null;
    locality: Extracted<string> | null;
    mobile: Extracted<string> | null;
    nationalId: Extracted<string> | null;
    uncertain: string[];
    missing: string[];
  };
};

export type IdOcrDraft = {
  source: "OCR_UNCONFIRMED";
  reviewRequired: true;
  draft: {
    nameAr: Extracted<string> | null;
    nationalId: Extracted<string> | null;
    sex: Extracted<"male" | "female"> | null;
    dob: Extracted<string> | null;
  };
};

export type RecogniserStatus = "ok" | "retake" | "unavailable";
export type RecogniserInfo = { provider: string; status: RecogniserStatus; reason?: string; quality?: { ok: boolean; retake: boolean; reasons: string[] } };
export type WithRecogniser<T> = T & { recogniser: RecogniserInfo };

/** Photo / voice upload: the file is sent as multipart and never stored by the server. `enhance: false` keeps the original bytes (no client re-encoding). */
const upload = <T>(path: string, file: File, fields: Record<string, string> = {}) => {
  const f = new FormData();
  f.append("file", file);
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return apiPostFormData<WithRecogniser<T>>(`/api/v1/patients/onboarding/draft/${path}`, f, { enhance: false });
};
export const postVoiceUpload = (file: File, locale: "ar" | "en") => upload<VoiceDraft>("voice-upload", file, { locale });
export const postIdUpload = (file: File, side: "front" | "back") => upload<IdOcrDraft>("id-upload", file, { side });
export const postInsuranceUpload = (file: File) => upload<{ source: "SCANNED_NOT_VERIFIED"; reviewRequired: true; eligibilityChecked: false; draft: Record<string, unknown> }>("insurance-upload", file);

export const postVoiceDraft = (transcript: string) => apiPost<VoiceDraft>("/api/v1/patients/onboarding/draft/voice-text", { transcript });
export const postIdOcrDraft = (lines: Array<{ text: string; confidence: number }>) => apiPost<IdOcrDraft>("/api/v1/patients/onboarding/draft/id-ocr", { lines, side: "front" });

export type RegistrationLinkRow = {
  id: string;
  clinicId: string;
  kind: "BRANCH_PERMANENT" | "SESSION";
  status: "ACTIVE" | "REVOKED" | "USED" | "EXPIRED" | "KEY_RETIRED";
  expiresAt: string | null;
  createdAt: string;
};
export type RegistrationLinkWithToken = RegistrationLinkRow & { token: string; url: string };

export const listLinks = (clinicId: string) => apiGet<{ items: RegistrationLinkRow[] }>(`/api/v1/registration/links?clinicId=${encodeURIComponent(clinicId)}`);
export const createLink = (clinicId: string, kind: RegistrationLinkRow["kind"]) => apiPost<RegistrationLinkWithToken>("/api/v1/registration/links", { clinicId, kind });
export const showLink = (id: string) => apiGet<RegistrationLinkWithToken>(`/api/v1/registration/links/${encodeURIComponent(id)}`);
export const revokeLink = (id: string) => apiPost<RegistrationLinkRow>(`/api/v1/registration/links/${encodeURIComponent(id)}/revoke`, {});

export type SubmissionStatus = "PENDING_REVIEW" | "ACCEPTED" | "REJECTED" | "EXPIRED";
export type SubmissionRow = {
  id: string;
  clinicId: string;
  clinicNameEn: string;
  clinicNameAr: string;
  status: SubmissionStatus;
  queueRef: string;
  fields: Record<string, string>;
  createdPatientId: string | null;
  matchedPatientId: string | null;
  createdAt: string;
};

export const listSubmissions = (status: SubmissionStatus) => apiGet<{ items: SubmissionRow[]; pendingCount: number }>(`/api/v1/registration/submissions?status=${status}`);
export const matchSubmission = (id: string) => apiPost<MatchResponse>(`/api/v1/registration/submissions/${encodeURIComponent(id)}/match`, {});
export const acceptSubmission = (id: string, body: { mode: "create"; patient: Record<string, unknown> } | { mode: "link"; patientId: string }) =>
  apiPost<{ id: string; status: "ACCEPTED"; patientId: string; created: boolean }>(`/api/v1/registration/submissions/${encodeURIComponent(id)}/accept`, body);
export const rejectSubmission = (id: string) => apiPost<{ id: string; status: "REJECTED" }>(`/api/v1/registration/submissions/${encodeURIComponent(id)}/reject`, {});

export type PublicRegistrationInfo = {
  clinicNameEn: string;
  clinicNameAr: string;
  branchNameEn: string;
  branchNameAr: string;
  locales: string[];
  defaultLocale: string;
  consentNoticeVersion: string;
  kind: "BRANCH_PERMANENT" | "SESSION";
};
export const fetchPublicRegistration = (token: string) => apiGet<PublicRegistrationInfo>(`/api/v1/public/registration/${encodeURIComponent(token)}`);
export const submitPublicRegistration = (token: string, body: { fields: Record<string, string>; consentAccepted: true; idempotencyKey: string }) =>
  apiPost<{ queueRef: string; status: "RECEIVED"; message: string; messageAr: string }>(`/api/v1/public/registration/${encodeURIComponent(token)}`, body);

/** First token = given name, the rest = family part (Egyptian names carry father and grandfather after the given name). */
export function splitFullName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  return c?.randomUUID ? c.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
