import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from "class-validator";

/** Channels a staff wizard may report. QR, WHATSAPP, IMPORT and MARKETPLACE are recorded by the server only. */
export const WIZARD_CHANNELS = ["MANUAL", "ID_SCAN", "VOICE"] as const;

export class WizardOnboardingEventDto {
  @ApiProperty({ enum: WIZARD_CHANNELS }) @IsIn(WIZARD_CHANNELS as unknown as string[]) channel!: (typeof WIZARD_CHANNELS)[number];
  @ApiProperty({ enum: ["STARTED", "COMPLETED", "ABANDONED", "FAILED"] }) @IsIn(["STARTED", "COMPLETED", "ABANDONED", "FAILED"]) stage!: "STARTED" | "COMPLETED" | "ABANDONED" | "FAILED";
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) clinicId?: string;
  @ApiPropertyOptional({ description: "Milliseconds from opening the form to the end of this stage" }) @IsOptional() @IsInt() @Min(0) @Max(86_400_000) durationMs?: number;
  @ApiPropertyOptional({ enum: ["VERIFIED_EXISTING", "POSSIBLE_MATCH", "CONFLICT", "NO_MATCH", "INSUFFICIENT_INFO"] })
  @IsOptional() @IsIn(["VERIFIED_EXISTING", "POSSIBLE_MATCH", "CONFLICT", "NO_MATCH", "INSUFFICIENT_INFO"]) matchOutcome?: string;
  @ApiPropertyOptional({ description: "A field filled from a scan or voice draft was corrected by staff" }) @IsOptional() @IsBoolean() corrected?: boolean;
  @ApiPropertyOptional({ description: "Staff linked the existing chart instead of creating a new one" }) @IsOptional() @IsBoolean() duplicateConfirmed?: boolean;
  @ApiPropertyOptional({ description: "false when no new chart came out of this registration (an existing chart was used)" }) @IsOptional() @IsBoolean() created?: boolean;
}

export class AnalyticsQueryDto {
  @ApiPropertyOptional({ example: "2027-03-01" }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @ApiPropertyOptional({ example: "2027-03-31" }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) clinicId?: string;
}
