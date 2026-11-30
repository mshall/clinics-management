import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsEnum, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from "class-validator";
import { Gender, PatientAcquisitionChannel } from "@prisma/client";
import { PASSPORT_WORKFLOWS } from "./onboarding-config";

export class PassportRedeemDto {
  @ApiProperty({ maxLength: 2000, description: "The text of the scanned QR code. Used once, never stored, never logged." })
  @IsString() @MinLength(8) @MaxLength(2000) token!: string;
  @ApiProperty({ enum: PASSPORT_WORKFLOWS })
  @IsIn([...PASSPORT_WORKFLOWS]) workflow!: (typeof PASSPORT_WORKFLOWS)[number];
  @ApiPropertyOptional({ description: "Branch the scan happens at (home branch of a patient created from it)." })
  @IsOptional() @IsString() @MaxLength(64) clinicId?: string;
}

/** Fields staff may complete or correct when creating from a scan. Only what the patient did not release (or what staff correct) is needed. */
export class PassportCreateOverridesDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) firstNameEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) lastNameEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) firstNameAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) lastNameAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional({ enum: Gender }) @IsOptional() @IsEnum(Gender) gender?: Gender;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) homeBranchId?: string;
  @ApiPropertyOptional({ enum: PatientAcquisitionChannel }) @IsOptional() @IsEnum(PatientAcquisitionChannel) acquisitionChannel?: PatientAcquisitionChannel;
}

export class PassportConfirmDto {
  @ApiProperty({ description: "The approvalRef of a released scan (this Clinic's id, not the Kiorex one)." })
  @IsString() @MaxLength(64) approvalRef!: string;
  @ApiProperty({ enum: ["create", "link"] })
  @IsIn(["create", "link"]) action!: "create" | "link";
  @ApiPropertyOptional({ description: "Required for action=link: the existing patient staff picked." })
  @IsOptional() @IsString() @MaxLength(64) patientId?: string;
  @ApiPropertyOptional({ type: PassportCreateOverridesDto })
  @IsOptional() @ValidateNested() @Type(() => PassportCreateOverridesDto) overrides?: PassportCreateOverridesDto;
}
