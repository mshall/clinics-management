import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class DiagnosisDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  icd10Code!: string;

  @ApiProperty()
  descriptionEn!: string;

  @ApiPropertyOptional({ nullable: true })
  descriptionAr!: string | null;

  @ApiProperty()
  isPrimary!: boolean;
}

export class EncounterMedicationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  drugName!: string;

  @ApiPropertyOptional({ nullable: true })
  drugProductId!: string | null;

  @ApiProperty()
  drugUnverified!: boolean;

  @ApiPropertyOptional({ nullable: true, description: "CL-02 override reason when high-severity alerts were acknowledged" })
  safetyOverrideReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  dosage!: string | null;

  @ApiPropertyOptional({ nullable: true })
  route!: string | null;

  @ApiPropertyOptional({ nullable: true })
  frequency!: string | null;

  @ApiPropertyOptional({ nullable: true })
  duration!: string | null;

  @ApiPropertyOptional({ nullable: true })
  instructions!: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  quantity?: number | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  quantityUnit?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  refills?: number | null;
}

export class EncounterDocumentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ["LAB", "RADIOLOGY", "PRESCRIPTION"] })
  kind!: string;

  @ApiProperty()
  originalFileName!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  sizeBytes!: number;

  @ApiProperty()
  createdAt!: string;
}

export class EncounterAmendmentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  amendedByName!: string;

  @ApiProperty()
  amendedAt!: string;

  @ApiProperty()
  wasLocked!: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  resignedByName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  resignedAt!: string | null;
}

export class EncounterDetailDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  clinicId!: string;

  @ApiPropertyOptional({ nullable: true, description: "Clinic display name (English)" })
  clinicNameEn!: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Clinic display name (Arabic)" })
  clinicNameAr!: string | null;

  @ApiProperty()
  patientId!: string;

  @ApiPropertyOptional({ nullable: true, description: "Patient MRN when patient row is joined" })
  patientMrn?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Patient display name (EN) when patient row is joined" })
  patientName?: string | null;

  @ApiProperty()
  clinicianId!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  visitType!: string;

  @ApiPropertyOptional({ nullable: true })
  chiefComplaint!: string | null;

  @ApiPropertyOptional({ nullable: true })
  subjective!: string | null;

  @ApiPropertyOptional({ nullable: true })
  objective!: string | null;

  @ApiPropertyOptional({ nullable: true })
  assessment!: string | null;

  @ApiPropertyOptional({ nullable: true })
  plan!: string | null;

  @ApiPropertyOptional({ nullable: true, type: Object })
  vitalsJson!: Record<string, unknown> | null;

  @ApiPropertyOptional({ nullable: true })
  heartRate!: number | null;

  @ApiPropertyOptional({ nullable: true })
  spo2!: number | null;

  @ApiPropertyOptional({ nullable: true })
  bpSystolic!: number | null;

  @ApiPropertyOptional({ nullable: true })
  bpDiastolic!: number | null;

  @ApiPropertyOptional({ nullable: true })
  temperature!: number | null;

  @ApiPropertyOptional({ nullable: true })
  weightKg!: number | null;

  @ApiPropertyOptional({ nullable: true })
  heightCm!: number | null;

  @ApiProperty()
  noMedications!: boolean;

  @ApiPropertyOptional({ description: "Whether visit fees and balances are visible for this viewer" })
  financialsVisible?: boolean;

  @ApiProperty({ description: "Visit fee captured when the encounter was created" })
  visitFeeAmount!: number;

  @ApiProperty({ description: "Currency for the visit fee and linked revenue" })
  visitFeeCurrency!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "Uncollected visit fee (RECEIVABLE ledger row; collectible until collected)",
  })
  visitBalanceDueAmount?: number | null;

  @ApiPropertyOptional({ nullable: true })
  visitBalanceDueCurrency?: string | null;

  @ApiPropertyOptional({ nullable: true })
  visitBalanceRevenueId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Linked booked appointment, if any" })
  appointmentId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  finalizedAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  clinicalTemplateId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: Object })
  specialtyFormResponses!: Record<string, unknown> | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  noteLockedAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  signedAt!: string | null;

  /** ERX P0-2: non-blocking warnings from finalize (e.g. PRACTITIONER_NOT_VERIFIED in WARN mode). Absent when there are none. */
  @ApiPropertyOptional({ type: [Object] })
  warnings?: { code: string; reason: string }[];

  @ApiPropertyOptional({ nullable: true, type: String })
  amendReason!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  amendedAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  signedByName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: "When the signed note locks (or locked)" })
  noteLocksAt!: string | null;

  @ApiProperty({ type: [EncounterAmendmentDto] })
  amendments!: EncounterAmendmentDto[];

  @ApiPropertyOptional({ nullable: true })
  followUpDueAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  followUpWeeks!: number | null;

  @ApiPropertyOptional({ nullable: true })
  followUpNote!: string | null;

  @ApiPropertyOptional()
  followUpStatus!: string;

  @ApiProperty({ type: [DiagnosisDto] })
  diagnoses!: DiagnosisDto[];

  @ApiProperty({ type: [EncounterMedicationDto] })
  medications!: EncounterMedicationDto[];

  @ApiProperty({ type: [EncounterDocumentDto] })
  documents!: EncounterDocumentDto[];

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}
