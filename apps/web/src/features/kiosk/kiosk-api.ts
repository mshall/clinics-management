import { apiUrl } from "@/lib/api-url";

/** Public kiosk API. A plain fetch with the tablet's secret in X-Kiosk-Token: no cookies, no staff token, nothing from the signed-in app is ever sent. */
export class KioskApiError extends Error {
  constructor(readonly status: number, readonly code?: string) { super(code ?? String(status)); }
}

async function call<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(apiUrl(`/api/v1/public/kiosk${path}`), {
    method, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { Accept: "application/json", "X-Kiosk-Token": token, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as (T & { code?: string }) | null;
  if (!res.ok) throw new KioskApiError(res.status, json?.code);
  return json as T;
}

export type KioskInfo = { clinicNameEn: string; clinicNameAr: string; branchNameEn: string; branchNameAr: string; consentNoticeVersion: string; idleSeconds: number };
export type KioskFields = { nameAr?: string; nameEn?: string; phone: string; nationalId?: string; dob?: string; sex?: "male" | "female" };
export type KioskReceipt = { status: "RECEIVED"; queueNumber: number; queueRef: string; message: string; messageAr: string; found?: true };
export type KioskSeeReception = { status: "SEE_RECEPTION"; message: string; messageAr: string };
export type KioskPassportPending = { status: "PENDING_PATIENT_APPROVAL"; approvalRef: string; pollAfterSeconds: number };
export type KioskIdentify = { phone?: string; dob?: string; nationalId?: string; bookingRef?: string };

export const kioskInfo = (t: string) => call<KioskInfo>(t, "GET", "/session");
export const kioskNewPatient = (t: string, fields: KioskFields, idempotencyKey: string) => call<KioskReceipt>(t, "POST", "/new-patient", { fields, consentAccepted: true, idempotencyKey });
export const kioskCheckIn = (t: string, b: KioskIdentify, idempotencyKey: string) => call<KioskReceipt | KioskSeeReception>(t, "POST", "/check-in", { ...b, idempotencyKey });
export const kioskAppointment = (t: string, b: KioskIdentify) => call<{ status: "FOUND"; startsAt: string; message: string; messageAr: string } | KioskSeeReception>(t, "POST", "/appointment", b);
export const kioskPassportRedeem = (t: string, token: string, idempotencyKey: string) => call<KioskPassportPending | KioskReceipt>(t, "POST", "/passport/redeem", { token, consentAccepted: true, idempotencyKey });
export const kioskPassportPoll = (t: string, approvalRef: string, key: string) => call<KioskPassportPending | KioskReceipt | KioskSeeReception>(t, "GET", `/passport/approvals/${encodeURIComponent(approvalRef)}?key=${encodeURIComponent(key)}`);
