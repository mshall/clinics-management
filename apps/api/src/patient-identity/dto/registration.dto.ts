import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { CreatePatientDto } from "../../patients/create-patient.dto.contract";

export class CreateRegistrationLinkDto {
  @ApiProperty({ description: "Branch (clinic) the link registers patients for" }) @IsString() @IsNotEmpty() @MaxLength(60) clinicId!: string;
  @ApiProperty({ enum: ["BRANCH_PERMANENT", "SESSION"] }) @IsIn(["BRANCH_PERMANENT", "SESSION"]) kind!: "BRANCH_PERMANENT" | "SESSION";
  @ApiPropertyOptional({ description: "SESSION only: seconds the link stays valid (default 900, max 3600)" })
  @IsOptional() @IsInt() @Min(60) @Max(3600) ttlSeconds?: number;
}

/** The ONLY fields a self-registering patient can send. Unknown keys are a 400. */
export class RegistrationFieldsDto {
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) nameAr?: string;
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) nameEn?: string;
  @ApiProperty({ maxLength: 40 }) @IsString() @MinLength(5) @MaxLength(40) phone!: string;
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) nationalId?: string;
  @ApiPropertyOptional({ example: "1990-01-31" }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) dob?: string;
  @ApiPropertyOptional({ enum: ["male", "female"] }) @IsOptional() @IsIn(["male", "female"]) sex?: "male" | "female";
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) locality?: string;
  @ApiPropertyOptional({ maxLength: 254 }) @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

export class SubmitRegistrationDto {
  @ApiProperty({ type: RegistrationFieldsDto }) @ValidateNested() @Type(() => RegistrationFieldsDto) fields!: RegistrationFieldsDto;
  @ApiProperty({ description: "Must be true: the patient accepted the privacy notice shown on the page" }) @IsBoolean() @Equals(true) consentAccepted!: boolean;
  @ApiProperty({ description: "Client generated unique key; a replay with the same key returns the first answer", minLength: 8, maxLength: 80 })
  @IsString() @MinLength(8) @MaxLength(80) @Matches(/^[A-Za-z0-9_-]+$/) idempotencyKey!: string;
  @ApiPropertyOptional({ description: "Milliseconds the patient spent on the form (client reported, used only for aggregate timing)" })
  @IsOptional() @IsInt() @Min(0) @Max(3_600_000) fillMs?: number;
}

export class ListSubmissionsQueryDto {
  @ApiPropertyOptional({ enum: ["PENDING_REVIEW", "ACCEPTED", "REJECTED", "EXPIRED"] })
  @IsOptional() @IsIn(["PENDING_REVIEW", "ACCEPTED", "REJECTED", "EXPIRED"]) status?: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED" | "EXPIRED";
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) clinicId?: string;
}

export class AcceptSubmissionDto {
  @ApiProperty({ enum: ["create", "link"], description: "create: register a NEW patient (existing create path, all its checks). link: attach to an existing patient the staff picked; nothing is merged or changed on that patient." })
  @IsIn(["create", "link"]) mode!: "create" | "link";
  @ApiPropertyOptional({ type: CreatePatientDto, description: "mode=create: the reviewed patient form" })
  @IsOptional() @ValidateNested() @Type(() => CreatePatientDto) patient?: CreatePatientDto;
  @ApiPropertyOptional({ description: "mode=link: the existing patient id" }) @IsOptional() @IsString() @MaxLength(60) patientId?: string;
}

export class RejectSubmissionDto {
  @ApiPropertyOptional({ maxLength: 120, description: "Accepted but NOT stored (a free note could contain patient data); the rejection itself is recorded." })
  @IsOptional() @IsString() @MaxLength(120) reason?: string;
}
