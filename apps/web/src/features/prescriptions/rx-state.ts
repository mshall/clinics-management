/**
 * ERX P2-6 UI: pure rules for the doctor's prescription panel. The server (`GET /encounters/:id/prescription/state`) is the source of truth;
 * this only turns its answer into one clear state for the screen. No clinical or legal wording is invented here.
 */
export const RX_CANCEL_REASON_CODES = ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "SAFETY", "OTHER"] as const;
export type RxCancelReasonCode = (typeof RX_CANCEL_REASON_CODES)[number];

export type RxVersionStatus = "ISSUED" | "SUPERSEDED" | "CANCELLED";
export type RxVersionDto = {
  version: number;
  status: RxVersionStatus;
  issuedAt: string;
  supersededAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
};
export type RxStateDto = { awaitingResign: boolean; sentToPharmacy: boolean; versions: RxVersionDto[] };

/** ISSUED: this version can be printed and sent. SUPERSEDED: amended, the old QR is dead, a re-sign is pending. CANCELLED: withdrawn. NONE: nothing issued yet. */
export type RxPanelState = "NONE" | "ISSUED" | "SUPERSEDED" | "CANCELLED";

export function rxPanelState(s: RxStateDto | undefined | null): RxPanelState {
  const latest = s?.versions[0];
  if (!latest) return "NONE";
  if (latest.status === "CANCELLED") return "CANCELLED";
  if (latest.status === "SUPERSEDED" || s?.awaitingResign) return "SUPERSEDED";
  return "ISSUED";
}

/** Only an issued, current prescription can be cancelled, printed or sent. */
export function rxCanAct(state: RxPanelState): boolean {
  return state === "ISSUED" || state === "NONE";
}

/** The reason text is required (the API wants 3 to 500 characters after trimming). */
export function cancelFormValid(code: RxCancelReasonCode | null, reason: string): boolean {
  const n = reason.trim().length;
  return code !== null && n >= 3 && n <= 500;
}

export function cancelBody(code: RxCancelReasonCode, reason: string): { reason: string; reasonCode: RxCancelReasonCode } {
  return { reason: reason.trim(), reasonCode: code };
}
