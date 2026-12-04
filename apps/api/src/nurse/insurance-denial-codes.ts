/**
 * CM06: coded denial reasons for the clinic's denial queue. A short, payer-neutral list in the spirit of the claim adjustment reason groups, so staff can
 * sort and follow up. A payer's own code or text stays on the claim line (rejectionReason) and is shown next to the coded reason.
 */
export const DENIAL_REASONS = [
  { code: "ELIGIBILITY", en: "Patient not eligible or card not valid on the service date", ar: "المريض غير مؤهل أو البطاقة غير سارية في تاريخ الخدمة" },
  { code: "NOT_COVERED", en: "Service not covered by the plan", ar: "الخدمة غير مشمولة في الخطة" },
  { code: "PREAUTH_MISSING", en: "Pre-authorisation missing or expired", ar: "موافقة مسبقة غير موجودة أو منتهية" },
  { code: "BENEFIT_LIMIT", en: "Benefit or annual limit reached", ar: "تم بلوغ حد المنفعة أو الحد السنوي" },
  { code: "PRICE_ABOVE_CONTRACT", en: "Amount above the contracted price", ar: "المبلغ أعلى من السعر المتعاقد عليه" },
  { code: "CODING_ERROR", en: "Diagnosis or service code error", ar: "خطأ في رمز التشخيص أو الخدمة" },
  { code: "DOCUMENTATION_MISSING", en: "Documents or medical report missing", ar: "مستندات أو تقرير طبي ناقص" },
  { code: "DUPLICATE", en: "Duplicate claim", ar: "مطالبة مكررة" },
  { code: "TIMELY_FILING", en: "Submitted after the payer's deadline", ar: "قُدمت بعد الموعد النهائي لجهة الدفع" },
  { code: "OTHER", en: "Other (see note)", ar: "أخرى (انظر الملاحظة)" },
] as const;
export type DenialReasonCode = (typeof DENIAL_REASONS)[number]["code"];
export const DENIAL_CODES = DENIAL_REASONS.map((r) => r.code) as readonly string[];
export const DENIAL_WORK_STATUSES = ["OPEN", "IN_PROGRESS", "APPEALED", "WRITTEN_OFF", "CLOSED"] as const;
export type DenialWorkStatus = (typeof DENIAL_WORK_STATUSES)[number];

export type AgeingBucket = "0_30" | "31_60" | "61_90" | "OVER_90";
/** Days since the denial (the rejected line's last change) on a given instant, and its bucket. */
export function ageing(deniedAt: Date, now: Date): { days: number; bucket: AgeingBucket } {
  const days = Math.max(0, Math.floor((now.getTime() - deniedAt.getTime()) / 86_400_000));
  return { days, bucket: days <= 30 ? "0_30" : days <= 60 ? "31_60" : days <= 90 ? "61_90" : "OVER_90" };
}
