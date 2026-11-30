import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

/** Search fields for "is this person already registered?". Every field optional; all bounded. Query values are never stored or logged. */
export class IdentityMatchBodyDto {
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) nationalId?: string;
  @ApiPropertyOptional({ maxLength: 40, description: "Accepted for forward compatibility; Clinic patients have no passport column, so it is reported in ignoredFields." })
  @IsOptional() @IsString() @MaxLength(40) passportNo?: string;
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) nameAr?: string;
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) nameEn?: string;
  @ApiPropertyOptional({ example: "1990-01-31", description: "A real date of birth. An approximate age is sent as approxAgeYears and is never turned into a date." })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) dob?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: 120 }) @IsOptional() @IsNumber() @Min(0) @Max(120) approxAgeYears?: number;
  @ApiPropertyOptional({ enum: ["male", "female", "other", "unknown"] }) @IsOptional() @IsIn(["male", "female", "other", "unknown"]) sex?: "male" | "female" | "other" | "unknown";
  @ApiPropertyOptional({ maxLength: 60 }) @IsOptional() @IsString() @MaxLength(60) mrn?: string;
}

export class VoiceDraftBodyDto {
  @ApiProperty({ maxLength: 4000, description: "Text of what the patient said (speech to text output). Treated as data: instructions inside it are never followed." })
  @IsString() @MaxLength(4000) transcript!: string;
  @ApiPropertyOptional({ enum: ["ar", "en"] }) @IsOptional() @IsIn(["ar", "en"]) locale?: "ar" | "en";
  @ApiPropertyOptional({ description: "MODE=mock only: ignore the transcript and use deterministic SYNTHETIC text from the mock provider (demos and tests)." })
  @IsOptional() @IsBoolean() mockSample?: boolean;
}

export class OcrLineDto {
  @ApiProperty({ maxLength: 200 }) @IsString() @MaxLength(200) text!: string;
  @ApiProperty({ minimum: 0, maximum: 1 }) @IsNumber() @Min(0) @Max(1) confidence!: number;
}

export class IdOcrDraftBodyDto {
  @ApiProperty({ type: [OcrLineDto], description: "At most 60 lines of recognised text" })
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OcrLineDto) lines!: OcrLineDto[];
  @ApiProperty({ enum: ["front", "back"] }) @IsIn(["front", "back"]) side!: "front" | "back";
  @ApiPropertyOptional({ description: "MODE=mock only: use deterministic SYNTHETIC lines from the mock provider." })
  @IsOptional() @IsBoolean() mockSample?: boolean;
}

export class InsuranceOcrDraftBodyDto {
  @ApiProperty({ type: [OcrLineDto], description: "At most 60 lines of recognised text" })
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OcrLineDto) lines!: OcrLineDto[];
  @ApiPropertyOptional({ description: "MODE=mock only: use deterministic SYNTHETIC lines from the mock provider." })
  @IsOptional() @IsBoolean() mockSample?: boolean;
}

export class CompletenessQueryDto {
  @ApiPropertyOptional({ description: "Workflow of the clinic policy: standard, emergency or walk_in_quick" })
  @IsOptional() @IsString() @MaxLength(40) workflow?: string;
}

/** Text fields of the multipart upload endpoints (the file itself comes from the interceptor). Validated by hand in the controller so a bad value gives a clear code. */
export class VoiceUploadBodyDto {
  @ApiPropertyOptional({ enum: ["ar", "en"] }) @IsOptional() @IsString() locale?: string;
}

export class IdUploadBodyDto {
  @ApiProperty({ enum: ["front", "back"] }) @IsString() side!: string;
}
