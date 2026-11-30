import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from "class-validator";

const MODALITIES = ["XR", "US", "CT", "MR", "MG", "DX", "NM", "PT", "FL", "BMD", "OPG", "CBCT", "CEPH", "OTHER"] as const;
const PRIORITIES = ["ROUTINE", "URGENT", "STAT"] as const;
const LATERALITIES = ["LEFT", "RIGHT", "BILATERAL", "NA"] as const;
const SUPERSEDE = ["AMENDED", "MODALITY_CHANGED", "CORRECTED", "OTHER"] as const;
const CANCEL = ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "DUPLICATE", "OTHER"] as const;

export class RadiologyExamDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) code?: string;
  @ApiProperty({ maxLength: 200 }) @IsString() @MinLength(2) @MaxLength(200) nameEn!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) nameAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) bodyRegion?: string;
  @ApiPropertyOptional({ enum: LATERALITIES }) @IsOptional() @IsIn(LATERALITIES as unknown as string[]) laterality?: (typeof LATERALITIES)[number];
  @ApiPropertyOptional({ description: "true = with contrast, false = without; omit when not stated" }) @IsOptional() @IsBoolean() contrast?: boolean;
}

export class CreateRadiologyReferralDto {
  @ApiProperty() @IsString() clinicId!: string;
  @ApiProperty() @IsString() patientId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() encounterId?: string;
  @ApiProperty({ enum: MODALITIES }) @IsIn(MODALITIES as unknown as string[]) modality!: (typeof MODALITIES)[number];
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES as unknown as string[]) priority?: (typeof PRIORITIES)[number];
  @ApiPropertyOptional({ maxLength: 500, description: "Clinical question / indication" }) @IsOptional() @IsString() @MaxLength(500) clinicalInfo?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(120) preferredCentreId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(200) preferredCentreName?: string | null;
  @ApiProperty({ type: [RadiologyExamDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RadiologyExamDto) exams!: RadiologyExamDto[];
}

export class UpdateRadiologyReferralDto {
  @ApiPropertyOptional({ enum: MODALITIES }) @IsOptional() @IsIn(MODALITIES as unknown as string[]) modality?: (typeof MODALITIES)[number];
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES as unknown as string[]) priority?: (typeof PRIORITIES)[number];
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) clinicalInfo?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(120) preferredCentreId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(200) preferredCentreName?: string | null;
  @ApiPropertyOptional({ type: [RadiologyExamDto] }) @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RadiologyExamDto) exams?: RadiologyExamDto[];
}

export class IssueRadiologyReferralDto {
  @ApiPropertyOptional({ description: "Set true to issue although the patient has an open referral for some of the same examinations (audited)" }) @IsOptional() @IsBoolean() acknowledgeDuplicates?: boolean;
}

export class AmendRadiologyReferralDto extends UpdateRadiologyReferralDto {
  @ApiPropertyOptional({ enum: SUPERSEDE }) @IsOptional() @IsIn(SUPERSEDE as unknown as string[]) reasonCode?: (typeof SUPERSEDE)[number];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() acknowledgeDuplicates?: boolean;
}

export class CancelRadiologyReferralDto {
  @ApiPropertyOptional({ enum: CANCEL }) @IsOptional() @IsIn(CANCEL as unknown as string[]) reasonCode?: (typeof CANCEL)[number];
  @ApiProperty({ minLength: 3, maxLength: 500 }) @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}
