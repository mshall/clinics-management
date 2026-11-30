import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Gender } from "@prisma/client";
import { Transform } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { PatientAcquisitionChannel } from "@prisma/client";
import { PatientAcquisitionFieldsDto } from "../../common/dto/patient-acquisition-fields.dto";
import { PatientAllergyInputDto } from "./patient-allergy-input.dto";

export class CreatePatientDto extends PatientAcquisitionFieldsDto {
  @ApiProperty({ enum: PatientAcquisitionChannel, description: "How the patient found the clinic" })
  @IsEnum(PatientAcquisitionChannel)
  declare acquisitionChannel: PatientAcquisitionChannel;
  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  firstNameEn!: string;

  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  lastNameEn!: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  firstNameAr!: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  lastNameAr!: string;

  @ApiPropertyOptional({ example: "1988-03-12" })
  @Transform(({ value }) => (typeof value === "string" && !value.trim() ? undefined : value))
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && String(v).trim() !== "")
  @IsDateString()
  dob?: string;

  @ApiProperty({ enum: Gender })
  @IsEnum(Gender)
  gender!: Gender;

  @ApiProperty({ example: "+971501112233" })
  @IsString()
  @MinLength(5)
  @MaxLength(40)
  phone!: string;

  @ApiPropertyOptional({ example: "patient@example.com" })
  @Transform(({ value }) => (typeof value === "string" && !value.trim() ? undefined : value))
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && String(v).trim() !== "")
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ description: "National ID / SSN (unique per organization when provided)" })
  @Transform(({ value }) => (typeof value === "string" && !value.trim() ? undefined : value))
  @IsOptional()
  @IsString()
  @MaxLength(64)
  nationalId?: string;

  @ApiPropertyOptional({ description: "Home branch clinic id" })
  @IsOptional()
  @IsString()
  homeBranchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isVip?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  needsChaperone?: boolean;

  @ApiPropertyOptional({
    description:
      "Egyptian market: set true to save although the date of birth or sex differs from what the National ID encodes (staff reviewed it). Format check only, not government verification.",
  })
  @IsOptional()
  @IsBoolean()
  identityMismatchAcknowledged?: boolean;

  @ApiPropertyOptional({
    description:
      "Staff confirm this is a DIFFERENT person who shares the phone with an existing chart (household phone). Ignored when the existing chart has the same name.",
  })
  @IsOptional()
  @IsBoolean()
  sharedPhoneConfirmed?: boolean;

  @ApiPropertyOptional({ type: [PatientAllergyInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PatientAllergyInputDto)
  allergies?: PatientAllergyInputDto[];
}
