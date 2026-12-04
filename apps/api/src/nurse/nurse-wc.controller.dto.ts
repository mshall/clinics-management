import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { Allow, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from "class-validator";
import { Lenient } from "../common/lenient-dto";

/** N05 — report an incident. */
@Lenient()
export class ReportIncidentBodyDto {
  @ApiProperty({ enum: ["FALL", "MEDICATION_ERROR", "NEAR_MISS", "PRESSURE_INJURY", "EQUIPMENT", "VIOLENCE", "OTHER"] })
  @IsString()
  category!: string;

  @ApiProperty({ enum: ["NONE", "MINOR", "MODERATE", "SEVERE", "DEATH"] })
  @IsString()
  harm!: string;

  @ApiProperty({ type: String, description: "When it happened (ISO date-time)" })
  @IsString()
  occurredAt!: string;

  @ApiProperty({ type: String, minLength: 10, maxLength: 2000 })
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  summary!: string;

  @ApiPropertyOptional({ type: String, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summaryAr?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  patientId?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  appointmentId?: string;

  @ApiPropertyOptional({ type: String, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  immediateAction?: string;

  @ApiPropertyOptional({ type: String, description: "Idempotency reference from the field app (offline replays)" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientRef?: string;
}

export class IncidentActionInputDto {
  @ApiProperty({ type: String })
  @IsString()
  text!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  ownerUserId?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  dueOn?: string;
}

/** N05 — reviewer findings and corrective actions. */
@Lenient()
export class UpdateIncidentReviewBodyDto {
  @ApiPropertyOptional({ type: String, maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  reviewNote?: string;

  @ApiPropertyOptional({ type: [IncidentActionInputDto] })
  @IsOptional()
  @IsArray()
  @Allow()
  addActions?: IncidentActionInputDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  doneActionIds?: string[];
}

/** N06 — amend a signed visit record (reason mandatory). */
@Lenient()
export class AmendVisitRecordBodyDto {
  @ApiProperty({ type: String, minLength: 5, maxLength: 1000 })
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional({ type: Object, isArray: true, description: "[{ field: assessment | intervention | evaluation | freeText | medicationFreeText | checklist, after }]" })
  @IsOptional()
  @IsArray()
  @Allow()
  changes?: { field: string; after: unknown }[];

  @ApiPropertyOptional({ type: Object, isArray: true, description: "[{ vitalsId, field: systolic | diastolic | pulse | temperatureC | spo2 | respiratoryRate | glucoseMgDl | painScore, after }]" })
  @IsOptional()
  @IsArray()
  @Allow()
  vitals?: { vitalsId: string; field: string; after: number | null }[];
}

/** N01 — record a scored assessment. */
@Lenient()
export class RecordAssessmentBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  appointmentId?: string;

  @ApiProperty({ type: String, example: "NORTON" })
  @IsString()
  instrument!: string;

  @ApiProperty({ type: Object, description: "Item id -> answer (option value, number, or [{ name, rating }] for activity items)" })
  @IsObject()
  answers!: Record<string, unknown>;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientRef?: string;
}

/** N01 — escalation entry after a critical prompt. */
@Lenient()
export class AssessmentEscalationBodyDto {
  @ApiProperty({ enum: ["CALLED_DOCTOR", "CALLED_123", "MONITORING", "OTHER"] })
  @IsString()
  action!: string;

  @ApiPropertyOptional({ type: String, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

@Lenient()
export class CloseCareTaskBodyDto {
  @ApiProperty({ enum: ["DONE", "CANCELLED"] })
  @IsIn(["DONE", "CANCELLED"])
  status!: "DONE" | "CANCELLED";
}

/** Platform: record a licence clearance for an instrument (human gate). */
@Lenient()
export class RecordInstrumentLicenceBodyDto {
  @ApiProperty({ type: String, minLength: 5, maxLength: 300, description: "Licence agreement or permission letter reference" })
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  evidenceRef!: string;

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** N02 — open a wound record. */
@Lenient()
export class CreateWoundBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;

  @ApiProperty({ type: String, example: "left heel" })
  @IsString()
  @MaxLength(120)
  site!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  side?: string;

  @ApiProperty({ enum: ["PRESSURE_INJURY", "DIABETIC_FOOT", "VENOUS", "ARTERIAL", "SURGICAL", "TRAUMATIC", "BURN", "OTHER"] })
  @IsString()
  kind!: string;

  @ApiPropertyOptional({ enum: ["STAGE_1", "STAGE_2", "STAGE_3", "STAGE_4", "UNSTAGEABLE", "DEEP_TISSUE"] })
  @IsOptional()
  @IsString()
  stage?: string;

  @ApiPropertyOptional({ type: String, description: "YYYY-MM-DD" })
  @IsOptional()
  @IsString()
  onsetOn?: string;
}

/** N02 — a dated wound measurement. */
@Lenient()
export class MeasureWoundBodyDto {
  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lengthMm!: number;

  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  widthMm!: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  depthMm?: number;

  @ApiProperty({ enum: ["NONE", "LOW", "MODERATE", "HIGH"] })
  @IsString()
  exudate!: string;

  @ApiPropertyOptional({ type: Object, description: "{ granulation, slough, necrotic, epithelial } percentages summing to 100" })
  @IsOptional()
  @IsObject()
  tissue?: Record<string, number>;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean()
  infectionSigns?: boolean;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  painScore?: number;

  @ApiPropertyOptional({ type: String, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  appointmentId?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  stage?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientRef?: string;
}

@Lenient()
export class CloseWoundBodyDto {
  @ApiProperty({ enum: ["HEALED", "CLOSED"] })
  @IsIn(["HEALED", "CLOSED"])
  outcome!: "HEALED" | "CLOSED";
}

/** N03 — visit start or end with a coarse location. */
@Lenient()
export class VerificationPointBodyDto {
  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  lng?: number;
}

@Lenient()
export class VerificationEndBodyDto extends VerificationPointBodyDto {
  @ApiProperty({ enum: ["CODE", "SIGNATURE"] })
  @IsIn(["CODE", "SIGNATURE"])
  method!: "CODE" | "SIGNATURE";

  @ApiPropertyOptional({ enum: ["PATIENT", "FAMILY"] })
  @IsOptional()
  @IsIn(["PATIENT", "FAMILY"])
  sendTo?: "PATIENT" | "FAMILY";
}

@Lenient()
export class VerificationCodeBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  code!: string;
}

@Lenient()
export class VerificationSignatureQueryDto {
  @ApiProperty({ enum: ["PATIENT", "FAMILY"] })
  @IsIn(["PATIENT", "FAMILY"])
  role!: "PATIENT" | "FAMILY";

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
}

/** N07 — offer an open shift to the agency's nurses. */
@Lenient()
export class ShiftOfferBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;

  @ApiProperty({ type: String })
  @IsString()
  startsAt!: string;

  @ApiProperty({ enum: [8, 12, 24] })
  @Type(() => Number)
  @IsInt()
  durationHours!: number;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  zone?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  expiresInHours?: number;
}

/** N08 — agency checklist template. */
@Lenient()
export class ChecklistTemplateBodyDto {
  @ApiProperty({ enum: ["IV_CANNULA", "URINARY_CATHETER", "NG_TUBE", "TRACHEOSTOMY", "INJECTION", "OTHER"] })
  @IsString()
  procedure!: string;

  @ApiProperty({ type: String })
  @IsString()
  titleEn!: string;

  @ApiProperty({ type: String })
  @IsString()
  titleAr!: string;

  @ApiProperty({ type: Object, isArray: true, description: "[{ en, ar }]" })
  @IsArray()
  @Allow()
  items!: { en: string; ar: string }[];

  @ApiPropertyOptional({ type: Object, isArray: true, description: "[{ key, en, ar, kind TEXT | NUMBER | DATE }]" })
  @IsOptional()
  @IsArray()
  @Allow()
  fields?: { key: string; en: string; ar: string; kind: "TEXT" | "NUMBER" | "DATE" }[];

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Allow()
  nextDueDays?: number | null;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  copiedFrom?: string;
}

@Lenient()
export class ChecklistRunBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  templateId!: string;

  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  appointmentId?: string;

  @ApiProperty({ type: Object, isArray: true, description: "[{ done, note? }] in template order" })
  @IsArray()
  @Allow()
  items!: { done: boolean; note?: string }[];

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  details?: Record<string, string | number>;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  clientRef?: string;
}

/** Staff app field photo (multipart fields next to `file`). */
@Lenient()
export class VisitPhotoBodyDto {
  @ApiProperty({ enum: ["WOUND", "OTHER"] })
  @IsString()
  kind!: string;

  @ApiProperty({ type: Boolean, description: "The patient agreed to the photo (true or \"true\" in multipart)" })
  @Allow()
  consent!: unknown;
}

@Lenient()
export class InstalmentPlanBodyDto {
  @ApiProperty({ type: String }) @IsString() invoiceId!: string;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() count!: number;
  @ApiProperty({ type: String }) @IsString() firstDueOn!: string;
  @ApiProperty({ enum: [7, 14, 30] }) @Type(() => Number) @IsInt() intervalDays!: number;
}

@Lenient()
export class InstalmentPaymentBodyDto {
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() index!: number;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() amountMinor!: number;
  @ApiProperty({ enum: ["CASH", "CARD", "TRANSFER", "WALLET"] }) @IsString() method!: string;
}

@Lenient()
export class VisitFeedbackBodyDto {
  @ApiProperty({ type: Number, minimum: 0, maximum: 10 }) @Type(() => Number) @IsInt() nps!: number;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 5 }) @IsOptional() @Type(() => Number) @IsInt() rating?: number;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

@Lenient()
export class TicketMoveBodyDto {
  @ApiProperty({ enum: ["ACKNOWLEDGED", "RESOLVED", "CLOSED", "OPEN"] }) @IsString() to!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

@Lenient()
export class FormTemplateBodyDto {
  @ApiPropertyOptional({ type: String, description: "existing form: saves a new draft version" }) @IsOptional() @IsString() @MaxLength(40) familyRef?: string;
  @ApiProperty({ enum: ["INTAKE", "MEDICAL_HISTORY", "QUESTIONNAIRE", "CONSENT"] }) @IsString() kind!: string;
  @ApiProperty({ type: String }) @IsString() @MaxLength(160) titleEn!: string;
  @ApiProperty({ type: String }) @IsString() @MaxLength(160) titleAr!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(20000) bodyEn?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(20000) bodyAr?: string;
  @ApiProperty({ type: [Object], description: "questions: {id, kind TEXT|YES_NO|CHOICE|DATE, labelEn, labelAr, required?, options?}" }) @IsArray() fields!: unknown[];
}

@Lenient()
export class FormApproveBodyDto {
  @ApiPropertyOptional({ type: String, description: "reference of the legal review (required for consent wording)" }) @IsOptional() @IsString() @MaxLength(120) legalReviewRef?: string;
}

@Lenient()
export class FormSignatureDto {
  @ApiProperty({ enum: ["PATIENT", "GUARDIAN"] }) @IsString() signedBy!: "PATIENT" | "GUARDIAN";
  @ApiProperty({ type: String }) @IsString() @MaxLength(120) signerName!: string;
  @ApiProperty({ enum: ["TYPED", "DRAWN"] }) @IsString() method!: "TYPED" | "DRAWN";
  @ApiProperty({ type: String, description: "typed name or the drawn signature (stored as a digest)" }) @IsString() @MaxLength(200000) signature!: string;
  @ApiProperty({ enum: ["en", "ar"] }) @IsString() locale!: "en" | "ar";
}

@Lenient()
export class FormPublicSubmitBodyDto {
  @ApiProperty({ type: String }) @IsString() digest!: string;
  @ApiProperty({ type: Object }) @IsObject() answers!: Record<string, string | boolean>;
  @ApiProperty({ type: FormSignatureDto }) @IsObject() signature!: FormSignatureDto;
}

@Lenient()
export class FormClinicSubmitBodyDto extends FormPublicSubmitBodyDto {
  @ApiProperty({ type: String }) @IsString() patientId!: string;
  @ApiProperty({ type: String }) @IsString() templateId!: string;
  @ApiProperty({ type: String }) @IsString() @MaxLength(80) idempotencyKey!: string;
}

@Lenient()
export class FormLinkBodyDto {
  @ApiProperty({ type: String }) @IsString() patientId!: string;
  @ApiProperty({ type: String }) @IsString() templateId!: string;
}

@Lenient()
export class EligibilityAnswerDto {
  @ApiProperty({ enum: ["ELIGIBLE", "NOT_ELIGIBLE", "PARTIAL", "UNKNOWN", "ERROR"] }) @IsString() status!: string;
  @ApiPropertyOptional({ type: Number }) @IsOptional() @Type(() => Number) @IsInt() coveragePercent?: number;
  @ApiPropertyOptional({ type: Number }) @IsOptional() @Type(() => Number) @IsInt() copayMinor?: number;
}

@Lenient()
export class EligibilityBodyDto {
  @ApiProperty({ type: String }) @IsString() patientId!: string;
  @ApiProperty({ type: String }) @IsString() payerCompanyId!: string;
  @ApiProperty({ enum: ["MANUAL", "MOCK"] }) @IsString() mode!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(64) memberRef?: string;
  @ApiPropertyOptional({ type: String, format: "date" }) @IsOptional() @IsString() validUntil?: string;
  @ApiPropertyOptional({ type: EligibilityAnswerDto }) @IsOptional() @IsObject() manual?: EligibilityAnswerDto;
}

@Lenient()
export class InsuranceEstimateBodyDto {
  @ApiProperty({ type: String }) @IsString() patientId!: string;
  @ApiProperty({ type: String }) @IsString() payerCompanyId!: string;
  @ApiProperty({ type: String }) @IsString() catalogItemId!: string;
  @ApiPropertyOptional({ type: String, format: "date" }) @IsOptional() @IsString() on?: string;
}

@Lenient()
export class PreauthItemDto {
  @ApiProperty({ type: String }) @IsString() catalogItemId!: string;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() quantity!: number;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() amountMinor!: number;
}

@Lenient()
export class PreauthBodyDto {
  @ApiProperty({ type: String }) @IsString() patientId!: string;
  @ApiProperty({ type: String }) @IsString() payerCompanyId!: string;
  @ApiProperty({ enum: ["MANUAL", "MOCK"] }) @IsString() mode!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(64) memberRef?: string;
  @ApiProperty({ type: [PreauthItemDto] }) @IsArray() items!: PreauthItemDto[];
  @ApiProperty({ type: String }) @IsString() @MaxLength(80) idempotencyKey!: string;
}

@Lenient()
export class PreauthMoveBodyDto {
  @ApiProperty({ enum: ["SUBMITTED", "IN_REVIEW", "APPROVED", "PARTIALLY_APPROVED", "REJECTED", "EXPIRED", "CANCELLED"] }) @IsString() to!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(80) payerReference?: string;
  @ApiPropertyOptional({ type: [Number] }) @IsOptional() @IsArray() approvedMinor?: number[];
  @ApiPropertyOptional({ type: String, format: "date" }) @IsOptional() @IsString() validUntil?: string;
}

@Lenient()
export class SurveyLinkBodyDto {
  @ApiPropertyOptional({ enum: ["ar", "en"] }) @IsOptional() @IsIn(["ar", "en"]) locale?: "ar" | "en";
}

@Lenient()
export class DataRequestBodyDto {
  @ApiProperty({ type: String }) @IsString() patientId!: string;
  @ApiProperty({ enum: ["ACCESS", "PORTABILITY", "CORRECTION", "ERASURE", "OBJECTION"] }) @IsString() kind!: string;
}

@Lenient()
export class DataRequestMoveBodyDto {
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() to?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() identityMethod?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @Allow() outcome?: { fulfilled: string[]; withheld: { recordType: string; reason: string }[] };
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(500) extendReason?: string;
}

@Lenient()
export class StockItemBodyDto {
  @ApiProperty({ type: String }) @IsString() sku!: string;
  @ApiProperty({ type: String }) @IsString() name!: string;
  @ApiProperty({ type: String }) @IsString() unit!: string;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() min!: number;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() max!: number;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() tracksExpiry?: boolean;
}

@Lenient()
export class StockReceiveBodyDto {
  @ApiProperty({ type: String }) @IsString() sku!: string;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() qty!: number;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() lotNo?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() expiresOn?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() locationRef?: string;
  @ApiProperty({ type: String }) @IsString() @MinLength(8) @MaxLength(100) idempotencyKey!: string;
}

@Lenient()
export class StockConsumeBodyDto {
  @ApiProperty({ type: String }) @IsString() sku!: string;
  @ApiProperty({ type: Number }) @Type(() => Number) @IsInt() qty!: number;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() appointmentId?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() locationRef?: string;
  @ApiProperty({ type: String }) @IsString() @MinLength(8) @MaxLength(100) idempotencyKey!: string;
}

@Lenient()
export class EquipmentBodyDto {
  @ApiProperty({ type: String }) @IsString() name!: string;
  @ApiProperty({ type: String }) @IsString() kind!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() serialNo?: string;
  @ApiPropertyOptional({ type: Number }) @IsOptional() @Type(() => Number) @IsInt() serviceIntervalDays?: number;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() nextServiceOn?: string;
}

@Lenient()
export class EquipmentEventBodyDto {
  @ApiProperty({ enum: ["SERVICE", "DOWN", "UP"] }) @IsIn(["SERVICE", "DOWN", "UP"]) kind!: "SERVICE" | "DOWN" | "UP";
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(300) note?: string;
}

