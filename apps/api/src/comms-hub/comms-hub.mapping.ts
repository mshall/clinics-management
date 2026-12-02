import { commsClient } from "@kiorex/engines";

/**
 * ADR-101 brief B: how a Clinic OutboundMessage row becomes a hub CommunicationRequest. Pure, unit-tested.
 * A template the table does not know, or a recipient address the hub contract cannot carry (phone not E.164), returns null and the row
 * stays on the legacy sender: the migration never drops a message because the mapping is incomplete.
 */
export type HubRequest = commsClient.CommsRequest;

const PURPOSE: Record<string, string> = {
  appointment_reminder_whatsapp: "APPOINTMENT_REMINDER",
  appointment_confirm: "APPOINTMENT_CONFIRMATION",
  kiorex_booking: "APPOINTMENT_CONFIRMATION",
  appointment_reschedule_link: "APPOINTMENT_CHANGE",
  waitlist_slot_offer: "WAITLIST_OFFER",
  waitlist_slot_booked: "APPOINTMENT_CHANGE",
  waitlist_offer_closed: "APPOINTMENT_CHANGE",
  installment_due_reminder: "PAYMENT_REMINDER",
  deposit_payment_link: "PAYMENT_REMINDER",
  nurse_family_update: "FAMILY_UPDATE",
  owner_shift_summary: "STAFF_ALERT",
  weekly_report: "REPORT_DELIVERY",
  password_reset: "ACCOUNT_SECURITY",
  security_alert: "ACCOUNT_SECURITY",
  ai_receptionist_reply: "CONVERSATIONAL_REPLY",
  prescription_ready: "PRESCRIPTION_UPDATE",
};

export function purposeForTemplate(templateKey: string | null | undefined): string | null {
  const k = templateKey?.trim();
  if (!k) return null;
  if (k.startsWith("recall_")) return "RECALL_REMINDER";
  return PURPOSE[k] ?? null;
}

const BASIS: Record<string, string> = { RECALL_REMINDER: "OPTED_IN", REVIEW_INVITATION: "OPTED_IN", MARKETING: "OPTED_IN", ACCOUNT_SECURITY: "SECURITY", SAFETY_ALERT: "SAFETY" };

/** E.164 or null. Accepts "+2010...", "002010...", "2010..." (country code present). A local "010..." is NOT guessed: it stays legacy. */
export function e164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  const digits = t.replace(/\D/g, "");
  const withCc = t.startsWith("+") ? digits : t.startsWith("00") ? digits.slice(2) : t.startsWith("0") ? "" : digits;
  return /^[1-9][0-9]{6,14}$/.test(withCc) ? `+${withCc}` : null;
}

export const hubIdempotencyKey = (outboundId: string) => `clinic.om.${outboundId}`;
export const outboundIdFromKey = (key: string | undefined | null): string | null => (key && key.startsWith("clinic.om.") ? key.slice("clinic.om.".length) : null);

export function requestForOutbound(row: {
  id: string; tenantId: string; patientId: string | null; channel: string; templateKey: string | null; variablesJson: unknown; toPhone: string; appointmentId?: string | null;
}, opts: { locale?: "ar" | "en"; dryRun?: boolean } = {}): HubRequest | null {
  const purpose = purposeForTemplate(row.templateKey);
  if (!purpose || !row.templateKey) return null;
  if (row.channel !== "WHATSAPP" && row.channel !== "SMS" && row.channel !== "EMAIL") return null;
  const recipient: HubRequest["recipient"] = {
    ref: row.patientId ?? `om:${row.id}`,
    kind: purpose === "FAMILY_UPDATE" ? "FAMILY_MEMBER" : row.patientId ? "PATIENT" : "STAFF",
  };
  if (row.channel === "EMAIL") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.toPhone)) return null;
    recipient.email = row.toPhone;
  } else {
    const phone = e164(row.toPhone);
    if (!phone) return null;
    recipient.phone = phone;
  }
  const variables: Record<string, string | number> = {};
  if (row.variablesJson && typeof row.variablesJson === "object" && !Array.isArray(row.variablesJson)) {
    for (const [k, v] of Object.entries(row.variablesJson as Record<string, unknown>)) {
      if ((typeof v === "string" && v.length <= 500) || (typeof v === "number" && Number.isFinite(v))) variables[k.slice(0, 64)] = v;
    }
  }
  const req: HubRequest = {
    idempotencyKey: hubIdempotencyKey(row.id),
    orgId: row.tenantId,
    purpose,
    templateKey: `clinic.${row.templateKey}`,
    ...(opts.locale ? { locale: opts.locale } : {}),
    recipient,
    variables,
    consent: { basis: BASIS[purpose] ?? "TRANSACTIONAL" },
    channels: [row.channel as "WHATSAPP" | "SMS" | "EMAIL"],
    ...(row.appointmentId ? { deepLink: { kind: "APPOINTMENT", ref: row.appointmentId } } : {}),
    ...(opts.dryRun ? { dryRun: true, idempotencyKey: `${hubIdempotencyKey(row.id)}.shadow` } : {}),
  };
  return commsClient.localProblem(req) ? null : req;
}
