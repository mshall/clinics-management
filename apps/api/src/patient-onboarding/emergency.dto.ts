import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import { Gender } from "@prisma/client";
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

/** Everything is optional on purpose: an emergency registration never blocks care. */
export class EmergencyRegisterDto {
  @ApiPropertyOptional({ enum: Gender }) @IsOptional() @IsEnum(Gender) gender?: Gender;
  @ApiPropertyOptional({ minimum: 0, maximum: 120, description: "An estimate. It is stored as an age estimate and is never turned into a date of birth." })
  @IsOptional() @IsInt() @Min(0) @Max(120) approxAgeYears?: number;
  @ApiPropertyOptional({ description: "Branch the person arrived at" }) @IsOptional() @IsString() @MaxLength(64) homeBranchId?: string;
}

export class EmergencyLinkDto {
  @ApiProperty({ description: "The full record staff identified this person as (this emergency chart is merged INTO it by the existing merge, on this explicit request)." })
  @IsString() @MaxLength(64) patientId!: string;
}
