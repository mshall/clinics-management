/**
 * WP6: AR/EN wording for the doctor's digital-trust workspace. Kept beside the screens so the wording can be tested.
 * Rules: never say a signature or document is legally approved, government approved or accepted everywhere. Unknown is said as unknown.
 */
import type { AlertSeverity, ClarificationStatus, EnrolmentState, Lang, RevokeReasonCode, SigningState } from "./rx-trust-model";
import type { CertificateExpiryLevel } from "./rx-trust-model";

type Pair = { en: string; ar: string };
const p = (en: string, ar: string): Pair => ({ en, ar });

export const SIGNING_LABEL: Record<SigningState, Pair> = {
  NOT_STARTED: p("Not signed yet", "لم تُوقَّع بعد"),
  SIGNATURE_PENDING: p("Waiting for your signature", "في انتظار توقيعك"),
  AUTHORISATION_REQUIRED: p("Needs your additional authorisation", "تحتاج إلى تفويضك الإضافي"),
  SIGNED: p("Digitally signed (verification may still be incomplete)", "موقّعة رقمياً (قد يكون التحقق غير مكتمل)"),
  SIGNATURE_FAILED: p("Signing failed. Nothing was signed.", "فشل التوقيع. لم يتم توقيع شيء."),
  OUTCOME_UNKNOWN: p("Signing result not confirmed. Do not assume it is signed.", "نتيجة التوقيع غير مؤكدة. لا تفترض أنها موقّعة."),
  EXPIRED: p("Signing request expired", "انتهت صلاحية طلب التوقيع"),
};
export const ENROLMENT_LABEL: Record<EnrolmentState | "UNKNOWN", Pair> = {
  NONE: p("No signing certificate enrolled", "لا توجد شهادة توقيع مسجّلة"),
  PENDING: p("Enrolment pending", "التسجيل قيد الانتظار"),
  ACTIVE: p("Signing certificate enrolled", "شهادة التوقيع مسجّلة"),
  REVOKED: p("Signing certificate revoked", "شهادة التوقيع مُلغاة"),
  EXPIRED: p("Signing certificate expired", "شهادة التوقيع منتهية"),
  UNKNOWN: p("Certificate status unknown", "حالة الشهادة غير معروفة"),
};
export const EXPIRY_LABEL: Record<CertificateExpiryLevel, (days: number | null) => Pair> = {
  UNKNOWN: () => p("Expiry date unknown. Check with your administrator.", "تاريخ الانتهاء غير معروف. راجع المسؤول."),
  EXPIRED: () => p("Certificate has expired. You cannot sign until it is renewed.", "انتهت صلاحية الشهادة. لا يمكنك التوقيع حتى تُجدَّد."),
  CRITICAL: (d) => p(`Certificate expires in ${d} day(s). Renew now.`, `تنتهي الشهادة خلال ${d} يوم. جدّدها الآن.`),
  WARNING: (d) => p(`Certificate expires in ${d} days.`, `تنتهي الشهادة خلال ${d} يوماً.`),
  OK: (d) => p(`Certificate valid for ${d} more days.`, `الشهادة صالحة لمدة ${d} يوماً أخرى.`),
};
export const SEVERITY_LABEL: Record<AlertSeverity, Pair> = {
  INFORMATIONAL: p("Information", "معلومة"),
  LOW: p("Low", "منخفضة"),
  MODERATE: p("Moderate", "متوسطة"),
  HIGH: p("High", "عالية"),
  CRITICAL: p("Critical", "حرجة"),
};
export const REASON_LABEL: Record<RevokeReasonCode, Pair> = {
  ISSUED_IN_ERROR: p("Issued in error", "صدرت بالخطأ"),
  CLINICAL_CHANGE: p("Clinical change", "تغيّر سريري"),
  PATIENT_REQUEST: p("Patient request", "طلب المريض"),
  SAFETY: p("Safety concern", "مخاوف تتعلق بالسلامة"),
  OTHER: p("Other", "أخرى"),
};
export const CLARIFICATION_STATUS: Record<ClarificationStatus, Pair> = {
  OPEN: p("Waiting for your answer", "في انتظار إجابتك"),
  ANSWERED: p("Answered", "تمت الإجابة"),
  CLOSED: p("Closed", "مغلقة"),
};

const COPY = {
  loading: p("Loading…", "جارٍ التحميل…"),
  error: p("Could not load this. Nothing has changed. Try again.", "تعذّر التحميل. لم يتغير شيء. حاول مرة أخرى."),
  retry: p("Try again", "إعادة المحاولة"),
  signingTitle: p("Digital signing", "التوقيع الرقمي"),
  signingNote: p("Signing is always your own action. It is never done automatically.", "التوقيع إجراء منك دائماً ولا يتم تلقائياً."),
  requestSignature: p("Sign with my certificate", "وقّع بشهادتي"),
  cannotSign: p("Signing is not available until your certificate is enrolled and valid.", "التوقيع غير متاح حتى تُسجَّل شهادتك وتكون صالحة."),
  certTitle: p("Certificate", "الشهادة"),
  noClaim: p("A digital signature here is a technical record. It does not mean government approval or acceptance everywhere.", "التوقيع الرقمي هنا سجل تقني. لا يعني موافقة حكومية ولا قبولاً في كل مكان."),
  alertsTitle: p("Safety alerts", "تنبيهات السلامة"),
  alertsUnknown: p("Safety checks could not be completed. This is NOT a clear result. Do not assume there are no interactions.", "لم تكتمل فحوصات السلامة. هذه ليست نتيجة سليمة. لا تفترض عدم وجود تداخلات."),
  alertsNone: p("No alerts found in the sources that were checked.", "لم يتم العثور على تنبيهات في المصادر التي تم فحصها."),
  alertsEmpty: p("Nothing to check yet. Add a medication.", "لا شيء للفحص بعد. أضف دواءً."),
  hardStop: p("Stop: cannot be overridden", "إيقاف: لا يمكن تجاوزه"),
  regulatory: p("Regulatory stop: no one can override", "إيقاف تنظيمي: لا يمكن لأحد تجاوزه"),
  changeRx: p("Change the prescription to continue.", "غيّر الوصفة للمتابعة."),
  unreviewed: p("Rule data not clinically reviewed", "بيانات القواعد لم تُراجع سريرياً"),
  response: p("Your response", "ردّك"),
  respOVERRIDE: p("Override with justification", "تجاوز مع التبرير"),
  respACCEPT_ALERT: p("I have read it and accept", "قرأته وأقبل"),
  respCHANGE_PRESCRIPTION: p("Change the prescription", "تغيير الوصفة"),
  respCANCEL: p("Cancel this medication", "إلغاء هذا الدواء"),
  justification: p("Justification (at least 15 characters)", "التبرير (15 حرفاً على الأقل)"),
  recordResponse: p("Record response", "تسجيل الرد"),
  prescriberOnly: p("Only the prescribing physician can override.", "يستطيع الطبيب الواصف فقط التجاوز."),
  revokeTitle: p("Revoke or replace this prescription", "إلغاء أو استبدال هذه الوصفة"),
  modeLabel: p("What do you want to do?", "ماذا تريد أن تفعل؟"),
  modeREVOKE: p("Revoke (no replacement)", "إلغاء (دون بديل)"),
  modeREPLACE: p("Revoke and write a replacement", "إلغاء وكتابة بديلة"),
  reasonCode: p("Reason", "السبب"),
  reasonText: p("Details (stay in the clinic record)", "التفاصيل (تبقى في سجل العيادة)"),
  consequences: p("The QR code stops working. The pharmacy and the patient are told it was revoked, with the reason category only. Anything already dispensed stays on record.", "يتوقف رمز QR عن العمل. يُبلَّغ الصيدلي والمريض بالإلغاء مع فئة السبب فقط. ما صُرف سابقاً يبقى مسجّلاً."),
  confirmIt: p("I understand and want to continue", "أفهم وأريد المتابعة"),
  doRevoke: p("Revoke prescription", "إلغاء الوصفة"),
  inboxTitle: p("Pharmacy clarification requests", "طلبات توضيح الصيدلية"),
  inboxEmpty: p("No clarification requests.", "لا توجد طلبات توضيح."),
  answer: p("Your answer", "إجابتك"),
  sendAnswer: p("Send answer", "إرسال الإجابة"),
  inboxNote: p("Answers go to the pharmacist only. Keep them to what is needed to dispense.", "تصل الإجابات إلى الصيدلي فقط. اقتصر على ما يلزم للصرف."),
  favTitle: p("Favourites and templates", "المفضلة والقوالب"),
  favNote: p("These add a medication only. You enter the dose, frequency and duration yourself every time.", "تضيف هذه الأدوية فقط. تُدخل الجرعة والتكرار والمدة بنفسك في كل مرة."),
  favEmpty: p("No favourites yet.", "لا توجد مفضلة بعد."),
  tplApproved: p("Approved template", "قالب معتمد"),
  tplUnavailable: p("Not available: not approved by clinical governance", "غير متاح: غير معتمد من الحوكمة السريرية"),
  add: p("Add medication", "إضافة الدواء"),
  tplEmpty: p("No templates.", "لا توجد قوالب."),
  history: p("Prescription history", "سجل الوصفات"),
  historyEmpty: p("No prescriptions issued for this visit.", "لا توجد وصفات صادرة لهذه الزيارة."),
} satisfies Record<string, Pair | undefined>;

export type CopyKey = keyof typeof COPY;
export function tx(key: CopyKey, lang: Lang): string {
  return COPY[key][lang];
}
export function pick(pair: Pair, lang: Lang): string {
  return pair[lang];
}
