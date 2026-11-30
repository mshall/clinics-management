import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from "class-validator";

const ROLES = ["PARENT", "LEGAL_GUARDIAN", "CAREGIVER", "SPOUSE", "CHILD", "REPRESENTATIVE", "EMERGENCY_CONTACT", "PRESCRIPTION_COLLECTOR"];
const SCOPES = ["BOOK_APPOINTMENTS", "VIEW_RECORDS", "GIVE_CONSENT", "PAY", "COLLECT_PRESCRIPTION", "RECEIVE_RESULTS", "RECEIVE_DELIVERY", "CONTACT_IN_EMERGENCY"];

export class GrantDto {
  @ApiProperty({ enum: SCOPES }) @IsIn(SCOPES) scope!: string;
  @ApiPropertyOptional({ description: "ISO timestamp; absent = no expiry" }) @IsOptional() @IsDateString() expiresAt?: string;
}

export class CreateRelationshipDto {
  @ApiProperty({ description: "The person who may act for this patient (must also be a patient record)" }) @IsString() @IsNotEmpty() @MaxLength(60) relatedPatientId!: string;
  @ApiProperty({ enum: ROLES, isArray: true }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(4) @IsIn(ROLES, { each: true }) roles!: string[];
  @ApiProperty({ type: [GrantDto], description: "Explicit grants: nothing is implied by a relationship" }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @ValidateNested({ each: true }) @Type(() => GrantDto) grants!: GrantDto[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() startsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endsAt?: string;
}

export class CanActDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(60) actorPatientId!: string;
  @ApiProperty({ enum: SCOPES }) @IsIn(SCOPES) scope!: string;
}
