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
