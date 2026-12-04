import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { Allow, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { Lenient } from "../common/lenient-dto";

@Lenient()
export class PhysioBodyChartBodyDto {
  @ApiProperty({ type: Object, isArray: true, description: "[{ region, side LEFT|RIGHT|CENTRE, view FRONT|BACK, kind PAIN|RADIATING|NUMBNESS|STIFFNESS, intensity 0-10 }]" })
  @IsArray()
  @Allow()
  marks!: unknown[];
}

@Lenient()
export class PhysioOutcomeScoreBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  planId?: string;

  @ApiProperty({ type: String, example: "PSFS" })
  @IsString()
  instrument!: string;

  @ApiProperty({ type: Object })
  @IsObject()
  answers!: Record<string, unknown>;
}

@Lenient()
export class PhysioOutcomeInviteBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  planId?: string;

  @ApiProperty({ type: String, example: "PSFS" })
  @IsString()
  instrument!: string;
}

@Lenient()
export class PhysioPublicOutcomeSubmitBodyDto {
  @ApiProperty({ type: Object })
  @IsObject()
  answers!: Record<string, unknown>;
}

@Lenient()
export class ExerciseLibraryItemBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(120)
  nameEn!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(120)
  nameAr!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(2000)
  instructionsEn!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(2000)
  instructionsAr!: string;

  @ApiProperty({ type: String, example: "KNEE" })
  @IsString()
  bodyRegion!: string;

  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  defaultSets!: number;

  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  defaultReps!: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  defaultHoldSeconds?: number;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ProgrammeItemDto {
  @ApiProperty({ type: String })
  @IsString()
  libraryItemId!: string;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  sets?: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  reps?: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  holdSeconds?: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  timesPerDay?: number;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  notesEn?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  notesAr?: string;
}

@Lenient()
export class ProgrammeFromLibraryBodyDto {
  @ApiProperty({ type: [ProgrammeItemDto] })
  @IsArray()
  @Allow()
  items!: ProgrammeItemDto[];
}

@Lenient()
export class HepDoneBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  ref!: string;

  @ApiPropertyOptional({ type: String, description: "YYYY-MM-DD, today or yesterday" })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  setsDone?: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  painDuring?: number;
}

@Lenient()
export class GroupSessionBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  clinicId!: string;

  @ApiProperty({ type: String })
  @IsString()
  clinicianId!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(120)
  title!: string;

  @ApiProperty({ type: String })
  @IsString()
  startsAt!: string;

  @ApiProperty({ type: String })
  @IsString()
  endsAt!: string;

  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  capacity!: number;

  @ApiPropertyOptional({ type: String, example: "150.00" })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  feeAmount?: string;
}

@Lenient()
export class GroupSeatBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  patientId!: string;
}

@Lenient()
export class GroupAttendanceBodyDto {
  @ApiProperty({ type: Object, isArray: true, description: "[{ patientId, attended }]" })
  @IsArray()
  @Allow()
  marks!: { patientId: string; attended: boolean }[];
}

@Lenient()
export class PhysioAuthorisationBodyDto {
  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(120)
  payerName!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(80)
  authRef!: string;

  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  authorisedSessions!: number;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  validFrom?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  validTo?: string;
}
