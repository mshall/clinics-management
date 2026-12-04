/**
 * Shared clinical instruments (world-class rows N01 nursing assessments and T02 physiotherapy outcome measures): one registry, one scorer, one licence gate.
 * Pure data and functions, no database. Each instrument is versioned; a score is always stored with the instrument version it was computed with.
 *
 * Licence (human gate): an instrument whose wording or scoring is owned by someone (licence "NEEDS_LICENCE") cannot be used until a platform operator has
 * recorded the licence clearance (ClinicalInstrumentLicence, evidence reference). Code never records that clearance. Instruments with licence "PUBLIC" are
 * public-domain or free clinical scales. Item wording here is short, factual criterion text (the scoring criteria), never a copyrighted questionnaire;
 * questionnaires whose item text is copyrighted (ODI, NDI, QuickDASH, LEFS, KOOS, Braden, MNA) are NOT bundled at all.
 *
 * Triggered safety prompts (ADR-025) are part of scoring: they are never behind a flag. A CRITICAL prompt (GCS 8 or less, AVPU P or U) must have an
 * escalation entry before the visit record can be signed, like a critical vital sign.
 */

export type Lang = { en: string; ar: string };
export type InstrumentProduct = "NURSE" | "PHYSIO";
export type Band = "NONE" | "LOW" | "MEDIUM" | "HIGH" | "MILD" | "MODERATE" | "SEVERE" | "CRITICAL";

export type ChoiceItem = { id: string; kind: "choice"; label: Lang; options: { value: string; points: number; label: Lang }[] };
export type NumberItem = { id: string; kind: "number"; label: Lang; min: number; max: number; integer: boolean; optional?: boolean };
/** PSFS style: the patient names up to `max` activities and rates each 0-10 (higher = better). */
export type ActivityItem = { id: string; kind: "activities"; label: Lang; min: number; max: number; scaleMin: number; scaleMax: number };
export type Item = ChoiceItem | NumberItem | ActivityItem;

export type TriggeredTask = { code: string; title: Lang; frequency?: Lang };
export type Trigger = { level: "PROMPT" | "CRITICAL"; code: string; message: Lang; tasks: TriggeredTask[] };

export type Instrument = {
  code: string;
  version: number;
  product: readonly InstrumentProduct[];
  domain: "PRESSURE_INJURY" | "FALLS" | "NUTRITION" | "PAIN" | "CONSCIOUSNESS" | "FUNCTION";
  name: Lang;
  licence: "PUBLIC" | "NEEDS_LICENCE";
  licenceNote: string;
  /** "sum" of item points, "mean" of activity ratings (one decimal), or "single" (one item's value / points). */
  scoring: "sum" | "mean" | "single";
  /** true when a higher score is better (function); false when a higher score means more risk or more pain. */
  higherIsBetter: boolean;
  /** Patient may fill it in on their phone (T02 self-completion). Clinician-observed scales (GCS, AVPU, Norton, Morse) are never patient-completed. */
  selfCompletable: boolean;
  items: readonly Item[];
  bands: readonly { band: Band; min: number; max: number; label: Lang }[];
  triggers: Partial<Record<Band, Trigger>>;
  minScore: number;
  maxScore: number;
};

const L = (en: string, ar: string): Lang => ({ en, ar });
const opt = (value: string, points: number, en: string, ar: string) => ({ value, points, label: L(en, ar) });

const REPOSITION: TriggeredTask = { code: "REPOSITION_2H", title: L("Reposition the patient", "تغيير وضعية المريض"), frequency: L("every 2 hours", "كل ساعتين") };
const SKIN_CHECK: TriggeredTask = { code: "SKIN_CHECK", title: L("Check skin over pressure points", "فحص الجلد فوق نقاط الضغط"), frequency: L("every visit", "في كل زيارة") };
const PRESSURE_SURFACE: TriggeredTask = { code: "PRESSURE_SURFACE", title: L("Arrange a pressure-relieving mattress or cushion", "توفير مرتبة أو وسادة مخففة للضغط") };
const FALL_ENV: TriggeredTask = { code: "FALL_ENVIRONMENT", title: L("Check the home for fall hazards (rugs, lighting, bathroom rails)", "فحص المنزل بحثًا عن مخاطر السقوط (السجاد والإضاءة ومقابض الحمام)") };
const FALL_AID: TriggeredTask = { code: "FALL_MOBILITY_AID", title: L("Review walking aid and footwear", "مراجعة أداة المشي والحذاء") };
const FALL_FAMILY: TriggeredTask = { code: "FALL_FAMILY_BRIEF", title: L("Brief the family on fall prevention", "توعية الأسرة بالوقاية من السقوط") };
const DIET_REFER: TriggeredTask = { code: "DIETITIAN_REFERRAL", title: L("Ask the doctor about a dietitian referral", "استشارة الطبيب بشأن الإحالة إلى أخصائي تغذية") };
const INTAKE_LOG: TriggeredTask = { code: "FOOD_INTAKE_LOG", title: L("Record food and fluid intake", "تسجيل الطعام والسوائل المتناولة"), frequency: L("daily", "يوميًا") };
const PAIN_REVIEW: TriggeredTask = { code: "PAIN_REVIEW", title: L("Inform the doctor and review pain relief", "إبلاغ الطبيب ومراجعة تسكين الألم") };

export const INSTRUMENTS: readonly Instrument[] = [
  {
    code: "NRS_PAIN",
    version: 1,
    product: ["NURSE", "PHYSIO"],
    domain: "PAIN",
    name: L("Numeric pain rating (0-10)", "مقياس الألم الرقمي (0-10)"),
    licence: "PUBLIC",
    licenceNote: "Numeric rating scale, public domain",
    scoring: "single",
    higherIsBetter: false,
    selfCompletable: true,
    items: [{ id: "pain", kind: "number", label: L("Pain now, from 0 (none) to 10 (worst imaginable)", "الألم الآن من 0 (لا ألم) إلى 10 (أسوأ ألم يمكن تخيله)"), min: 0, max: 10, integer: true }],
    bands: [
      { band: "NONE", min: 0, max: 0, label: L("No pain", "لا ألم") },
      { band: "MILD", min: 1, max: 3, label: L("Mild", "خفيف") },
      { band: "MODERATE", min: 4, max: 6, label: L("Moderate", "متوسط") },
      { band: "SEVERE", min: 7, max: 10, label: L("Severe", "شديد") },
    ],
    triggers: { SEVERE: { level: "PROMPT", code: "SEVERE_PAIN", message: L("Severe pain: inform the doctor and review pain relief", "ألم شديد: أبلغ الطبيب وراجع تسكين الألم"), tasks: [PAIN_REVIEW] } },
    minScore: 0,
    maxScore: 10,
  },
  {
    code: "AVPU",
    version: 1,
    product: ["NURSE"],
    domain: "CONSCIOUSNESS",
    name: L("AVPU consciousness scale", "مقياس الوعي AVPU"),
    licence: "PUBLIC",
    licenceNote: "Public-domain first-aid scale",
    scoring: "single",
    higherIsBetter: false,
    selfCompletable: false,
    items: [
      {
        id: "response",
        kind: "choice",
        label: L("Best response", "أفضل استجابة"),
        options: [opt("A", 0, "Alert", "يقظ"), opt("V", 1, "Responds to voice", "يستجيب للصوت"), opt("P", 2, "Responds to pain only", "يستجيب للألم فقط"), opt("U", 3, "Unresponsive", "لا يستجيب")],
      },
    ],
    bands: [
      { band: "NONE", min: 0, max: 0, label: L("Alert", "يقظ") },
      { band: "MEDIUM", min: 1, max: 1, label: L("Responds to voice", "يستجيب للصوت") },
      { band: "CRITICAL", min: 2, max: 3, label: L("Responds to pain or unresponsive", "يستجيب للألم أو لا يستجيب") },
    ],
    triggers: {
      MEDIUM: { level: "PROMPT", code: "REDUCED_ALERTNESS", message: L("Reduced alertness: recheck and inform the doctor", "انخفاض اليقظة: أعد التقييم وأبلغ الطبيب"), tasks: [] },
      CRITICAL: { level: "CRITICAL", code: "REDUCED_CONSCIOUSNESS", message: L("Reduced consciousness: call emergency services or the doctor now and log the action", "انخفاض مستوى الوعي: اتصل بالطوارئ أو الطبيب فورًا وسجّل الإجراء"), tasks: [] },
    },
    minScore: 0,
    maxScore: 3,
  },
  {
    code: "GCS",
    version: 1,
    product: ["NURSE"],
    domain: "CONSCIOUSNESS",
    name: L("Glasgow Coma Scale", "مقياس غلاسكو للغيبوبة"),
    licence: "PUBLIC",
    licenceNote: "Free clinical use (Teasdale and Jennett, 1974); criteria text only",
    scoring: "sum",
    higherIsBetter: true,
    selfCompletable: false,
    items: [
      { id: "eye", kind: "choice", label: L("Eye opening", "فتح العين"), options: [opt("4", 4, "Spontaneous", "تلقائي"), opt("3", 3, "To sound", "للصوت"), opt("2", 2, "To pressure", "للضغط"), opt("1", 1, "None", "لا شيء")] },
      { id: "verbal", kind: "choice", label: L("Verbal response", "الاستجابة اللفظية"), options: [opt("5", 5, "Oriented", "واعٍ بالمكان والزمان"), opt("4", 4, "Confused", "مشوش"), opt("3", 3, "Words", "كلمات"), opt("2", 2, "Sounds", "أصوات"), opt("1", 1, "None", "لا شيء")] },
      { id: "motor", kind: "choice", label: L("Motor response", "الاستجابة الحركية"), options: [opt("6", 6, "Obeys commands", "يطيع الأوامر"), opt("5", 5, "Localising", "يحدد موضع الألم"), opt("4", 4, "Normal flexion", "انثناء طبيعي"), opt("3", 3, "Abnormal flexion", "انثناء غير طبيعي"), opt("2", 2, "Extension", "بسط"), opt("1", 1, "None", "لا شيء")] },
    ],
    bands: [
      { band: "MILD", min: 13, max: 15, label: L("Mild (13-15)", "خفيف (13-15)") },
      { band: "MODERATE", min: 9, max: 12, label: L("Moderate (9-12)", "متوسط (9-12)") },
      { band: "CRITICAL", min: 3, max: 8, label: L("Severe (8 or less)", "شديد (8 أو أقل)") },
    ],
    triggers: {
      MODERATE: { level: "PROMPT", code: "GCS_MODERATE", message: L("Reduced GCS: inform the doctor now", "انخفاض مقياس غلاسكو: أبلغ الطبيب فورًا"), tasks: [] },
      CRITICAL: { level: "CRITICAL", code: "GCS_SEVERE", message: L("GCS 8 or less: call emergency services now and log the action", "مقياس غلاسكو 8 أو أقل: اتصل بالطوارئ فورًا وسجّل الإجراء"), tasks: [] },
    },
    minScore: 3,
    maxScore: 15,
  },
  {
    code: "NORTON",
    version: 1,
    product: ["NURSE"],
    domain: "PRESSURE_INJURY",
    name: L("Norton pressure-injury risk scale", "مقياس نورتون لخطر إصابات الضغط"),
    licence: "PUBLIC",
    licenceNote: "Norton, McLaren and Exton-Smith (1962), public domain",
    scoring: "sum",
    higherIsBetter: true,
    selfCompletable: false,
    items: (
      [
        ["physical", "Physical condition", "الحالة الجسدية", ["Good", "جيدة"], ["Fair", "مقبولة"], ["Poor", "سيئة"], ["Very bad", "سيئة جدًا"]],
        ["mental", "Mental condition", "الحالة الذهنية", ["Alert", "يقظ"], ["Apathetic", "لا مبالٍ"], ["Confused", "مشوش"], ["Stuporous", "شبه غائب عن الوعي"]],
        ["activity", "Activity", "النشاط", ["Ambulant", "يمشي"], ["Walks with help", "يمشي بمساعدة"], ["Chair-bound", "ملازم للكرسي"], ["Bed-bound", "ملازم للفراش"]],
        ["mobility", "Mobility", "الحركة", ["Full", "كاملة"], ["Slightly limited", "محدودة قليلًا"], ["Very limited", "محدودة جدًا"], ["Immobile", "عديم الحركة"]],
        ["continence", "Continence", "التحكم في الإخراج", ["Continent", "متحكم"], ["Occasionally incontinent", "سلس عرضي"], ["Usually urinary", "سلس بولي غالبًا"], ["Doubly incontinent", "سلس بولي وبرازي"]],
      ] as const
    ).map(([id, en, ar, ...o]) => ({ id, kind: "choice" as const, label: L(en, ar), options: o.map(([oe, oa], i) => opt(String(4 - i), 4 - i, oe, oa)) })),
    bands: [
      { band: "LOW", min: 15, max: 20, label: L("Low risk (15-20)", "خطر منخفض (15-20)") },
      { band: "MEDIUM", min: 13, max: 14, label: L("At risk (13-14)", "معرّض للخطر (13-14)") },
      { band: "HIGH", min: 5, max: 12, label: L("High risk (12 or less)", "خطر مرتفع (12 أو أقل)") },
    ],
    triggers: {
      MEDIUM: { level: "PROMPT", code: "PRESSURE_INJURY_RISK", message: L("Pressure-injury risk: add repositioning and skin checks to the plan", "خطر إصابات الضغط: أضف تغيير الوضعية وفحص الجلد إلى الخطة"), tasks: [REPOSITION, SKIN_CHECK] },
      HIGH: { level: "PROMPT", code: "PRESSURE_INJURY_HIGH_RISK", message: L("High pressure-injury risk: repositioning, skin checks and a pressure-relieving surface", "خطر مرتفع لإصابات الضغط: تغيير الوضعية وفحص الجلد وسطح مخفف للضغط"), tasks: [REPOSITION, SKIN_CHECK, PRESSURE_SURFACE] },
    },
    minScore: 5,
    maxScore: 20,
  },
  {
    code: "MORSE_FALL",
    version: 1,
    product: ["NURSE", "PHYSIO"],
    domain: "FALLS",
    name: L("Morse Fall Scale", "مقياس مورس للسقوط"),
    licence: "NEEDS_LICENCE",
    licenceNote: "Morse (1989): free clinical use with attribution is stated by the author; a human must confirm and record the clearance before use",
    scoring: "sum",
    higherIsBetter: false,
    selfCompletable: false,
    items: [
      { id: "history", kind: "choice", label: L("Fall in the last 3 months", "سقوط خلال آخر 3 أشهر"), options: [opt("no", 0, "No", "لا"), opt("yes", 25, "Yes", "نعم")] },
      { id: "secondary", kind: "choice", label: L("More than one medical diagnosis", "أكثر من تشخيص طبي"), options: [opt("no", 0, "No", "لا"), opt("yes", 15, "Yes", "نعم")] },
      { id: "aid", kind: "choice", label: L("Walking aid", "أداة المشي"), options: [opt("none", 0, "None, bed rest or nurse assists", "لا شيء أو راحة في الفراش أو بمساعدة الممرض"), opt("crutch", 15, "Crutches, cane or walker", "عكازات أو عصا أو مشاية"), opt("furniture", 30, "Holds on to furniture", "يستند إلى الأثاث")] },
      { id: "iv", kind: "choice", label: L("IV line or heparin lock", "خط وريدي أو قفل هيبارين"), options: [opt("no", 0, "No", "لا"), opt("yes", 20, "Yes", "نعم")] },
      { id: "gait", kind: "choice", label: L("Gait", "طريقة المشي"), options: [opt("normal", 0, "Normal, bed rest or wheelchair", "طبيعية أو راحة في الفراش أو كرسي متحرك"), opt("weak", 10, "Weak", "ضعيفة"), opt("impaired", 20, "Impaired", "مختلة")] },
      { id: "mental", kind: "choice", label: L("Mental status", "الحالة الذهنية"), options: [opt("oriented", 0, "Knows own limits", "يدرك حدود قدرته"), opt("forgets", 15, "Overestimates or forgets limits", "يبالغ في تقدير قدرته أو ينساها")] },
    ],
    bands: [
      { band: "LOW", min: 0, max: 24, label: L("Low risk (0-24)", "خطر منخفض (0-24)") },
      { band: "MEDIUM", min: 25, max: 44, label: L("Moderate risk (25-44)", "خطر متوسط (25-44)") },
      { band: "HIGH", min: 45, max: 125, label: L("High risk (45 or more)", "خطر مرتفع (45 أو أكثر)") },
    ],
    triggers: {
      MEDIUM: { level: "PROMPT", code: "FALL_RISK", message: L("Fall risk: check the home and the walking aid", "خطر السقوط: افحص المنزل وأداة المشي"), tasks: [FALL_ENV, FALL_AID] },
      HIGH: { level: "PROMPT", code: "FALL_HIGH_RISK", message: L("High fall risk: fall-prevention plan and family briefing", "خطر سقوط مرتفع: خطة وقاية من السقوط وتوعية الأسرة"), tasks: [FALL_ENV, FALL_AID, FALL_FAMILY] },
    },
    minScore: 0,
    maxScore: 125,
  },
  {
    code: "MUST",
    version: 1,
    product: ["NURSE"],
    domain: "NUTRITION",
    name: L("Malnutrition Universal Screening Tool ('MUST')", "أداة الفحص الشامل لسوء التغذية (MUST)"),
    licence: "NEEDS_LICENCE",
    licenceNote: "'MUST' is owned by BAPEN; reproduction in software needs BAPEN's permission, recorded by a human before use",
    scoring: "sum",
    higherIsBetter: false,
    selfCompletable: false,
    items: [
      { id: "bmi", kind: "choice", label: L("BMI score", "درجة مؤشر كتلة الجسم"), options: [opt("0", 0, "Over 20", "أكثر من 20"), opt("1", 1, "18.5 to 20", "من 18.5 إلى 20"), opt("2", 2, "Under 18.5", "أقل من 18.5")] },
      { id: "loss", kind: "choice", label: L("Unplanned weight loss in 3 to 6 months", "فقدان وزن غير مخطط خلال 3 إلى 6 أشهر"), options: [opt("0", 0, "Under 5%", "أقل من 5%"), opt("1", 1, "5% to 10%", "من 5% إلى 10%"), opt("2", 2, "Over 10%", "أكثر من 10%")] },
      { id: "acute", kind: "choice", label: L("Acutely ill and no intake for more than 5 days", "مرض حاد وعدم تناول طعام لأكثر من 5 أيام"), options: [opt("0", 0, "No", "لا"), opt("2", 2, "Yes", "نعم")] },
    ],
    bands: [
      { band: "LOW", min: 0, max: 0, label: L("Low risk", "خطر منخفض") },
      { band: "MEDIUM", min: 1, max: 1, label: L("Medium risk", "خطر متوسط") },
      { band: "HIGH", min: 2, max: 6, label: L("High risk", "خطر مرتفع") },
    ],
    triggers: {
      MEDIUM: { level: "PROMPT", code: "NUTRITION_RISK", message: L("Nutrition risk: record intake", "خطر سوء التغذية: سجّل المتناول"), tasks: [INTAKE_LOG] },
      HIGH: { level: "PROMPT", code: "NUTRITION_HIGH_RISK", message: L("High nutrition risk: record intake and ask about a dietitian", "خطر مرتفع لسوء التغذية: سجّل المتناول واستشر بشأن أخصائي التغذية"), tasks: [INTAKE_LOG, DIET_REFER] },
    },
    minScore: 0,
    maxScore: 6,
  },
  {
    code: "PSFS",
    version: 1,
    product: ["PHYSIO"],
    domain: "FUNCTION",
    name: L("Patient-Specific Functional Scale", "مقياس الوظيفة الخاص بالمريض"),
    licence: "PUBLIC",
    licenceNote: "Stratford et al. (1995), free to use; the patient names the activities",
    scoring: "mean",
    higherIsBetter: true,
    selfCompletable: true,
    items: [{ id: "activities", kind: "activities", label: L("Up to 5 activities you find hard, each rated 0 (unable) to 10 (as before the problem)", "حتى 5 أنشطة تجد صعوبة فيها، تُقيَّم كل منها من 0 (غير قادر) إلى 10 (كما كنت قبل المشكلة)"), min: 1, max: 5, scaleMin: 0, scaleMax: 10 }],
    bands: [
      { band: "SEVERE", min: 0, max: 3.9, label: L("Severe limitation", "قيود شديدة") },
      { band: "MODERATE", min: 4, max: 6.9, label: L("Moderate limitation", "قيود متوسطة") },
      { band: "MILD", min: 7, max: 10, label: L("Mild limitation", "قيود خفيفة") },
    ],
    triggers: {},
    minScore: 0,
    maxScore: 10,
  },
];

export function instrumentByCode(code: string, version?: number): Instrument | null {
  const all = INSTRUMENTS.filter((i) => i.code === code);
  if (!all.length) return null;
  return version ? (all.find((i) => i.version === version) ?? null) : all.reduce((a, b) => (b.version > a.version ? b : a));
}

export function instrumentsFor(product: InstrumentProduct) {
  return INSTRUMENTS.filter((i) => i.product.includes(product));
}

export type Answers = Record<string, string | number | { name: string; rating: number }[]>;
export type ScoreResult = { score: number; band: Band; bandLabel: Lang; triggers: Trigger[]; normalised: Answers };

export class InstrumentError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Validates the answers strictly (every required item, allowed values only, ranges) and scores them. Throws InstrumentError on any invalid input. */
export function scoreInstrument(inst: Instrument, answers: Answers): ScoreResult {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) throw new InstrumentError("INVALID_ANSWERS", "answers must be an object");
  const extra = Object.keys(answers).filter((k) => !inst.items.some((i) => i.id === k));
  if (extra.length) throw new InstrumentError("UNKNOWN_ITEM", `unknown item ${extra[0]}`);
  const normalised: Answers = {};
  const values: number[] = [];
  for (const item of inst.items) {
    const a = answers[item.id];
    if (item.kind === "choice") {
      const o = item.options.find((x) => x.value === String(a));
      if (!o) throw new InstrumentError("INVALID_ANSWER", `${item.id}: choose one of ${item.options.map((x) => x.value).join(", ")}`);
      normalised[item.id] = o.value;
      values.push(o.points);
    } else if (item.kind === "number") {
      if (a === undefined && item.optional) continue;
      if (typeof a !== "number" || !Number.isFinite(a) || a < item.min || a > item.max || (item.integer && !Number.isInteger(a))) throw new InstrumentError("INVALID_ANSWER", `${item.id}: a ${item.integer ? "whole " : ""}number from ${item.min} to ${item.max}`);
      normalised[item.id] = a;
      values.push(a);
    } else {
      if (!Array.isArray(a) || a.length < item.min || a.length > item.max) throw new InstrumentError("INVALID_ANSWER", `${item.id}: between ${item.min} and ${item.max} activities`);
      const acts = a.map((x) => {
        const name = typeof x?.name === "string" ? x.name.trim().slice(0, 120) : "";
        if (!name || typeof x.rating !== "number" || !Number.isInteger(x.rating) || x.rating < item.scaleMin || x.rating > item.scaleMax) throw new InstrumentError("INVALID_ANSWER", `${item.id}: each activity needs a name and a whole rating ${item.scaleMin}-${item.scaleMax}`);
        return { name, rating: x.rating };
      });
      normalised[item.id] = acts;
      values.push(...acts.map((x) => x.rating));
    }
  }
  let score: number;
  if (inst.scoring === "sum") score = values.reduce((s, v) => s + v, 0);
  else if (inst.scoring === "mean") score = Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10;
  else score = values[0]!;
  const b = inst.bands.find((x) => score >= x.min && score <= x.max);
  if (!b) throw new InstrumentError("SCORE_OUT_OF_RANGE", `score ${score} is outside ${inst.code} bands`);
  const t = inst.triggers[b.band];
  return { score, band: b.band, bandLabel: b.label, triggers: t ? [t] : [], normalised };
}

/** Licence gate: PUBLIC instruments always; NEEDS_LICENCE only when a human recorded the clearance (codes passed in from ClinicalInstrumentLicence). */
export function instrumentUsable(inst: Instrument, clearedCodes: ReadonlySet<string>) {
  return inst.licence === "PUBLIC" || clearedCodes.has(inst.code);
}

/** Change from a baseline in the instrument's "better" direction (positive = improvement). */
export function improvement(inst: Instrument, baseline: number, latest: number) {
  const d = Math.round((latest - baseline) * 10) / 10;
  return inst.higherIsBetter ? d : -d;
}

/** Public catalogue view for staff UIs and the self-completion page (no scoring internals beyond item options). */
export function instrumentView(inst: Instrument, usable: boolean) {
  return {
    code: inst.code,
    version: inst.version,
    domain: inst.domain,
    name: inst.name,
    licence: inst.licence,
    usable,
    selfCompletable: inst.selfCompletable,
    higherIsBetter: inst.higherIsBetter,
    minScore: inst.minScore,
    maxScore: inst.maxScore,
    items: inst.items,
    bands: inst.bands,
  };
}
