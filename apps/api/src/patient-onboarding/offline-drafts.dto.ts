import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, ValidateNested } from "class-validator";
import { CreatePatientDto } from "../patients/create-patient.dto.contract";

export class OfflineDraftSyncDto {
  @ApiProperty({ description: "Temporary client id of the provisional registration (never a patient id)" })
  @IsString() @Matches(/^[A-Za-z0-9_-]{8,80}$/) clientDraftId!: string;
  @ApiProperty({ type: CreatePatientDto }) @ValidateNested() @Type(() => CreatePatientDto) patient!: CreatePatientDto;
  @ApiPropertyOptional({ description: "Staff reviewed the possible matches and say this is a different person: skip the possible-match stop (the phone, national id and identity checks of the normal create path still apply)." })
  @IsOptional() @IsBoolean() registerAsNew?: boolean;
  @ApiPropertyOptional({ maxLength: 30 }) @IsOptional() @IsString() @MaxLength(30) clientCreatedAt?: string;
}
