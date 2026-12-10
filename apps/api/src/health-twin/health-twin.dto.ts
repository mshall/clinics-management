import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsString, Matches, MaxLength, MinLength } from "class-validator";

/** Record types a clinician may place on the reference anatomy. Anything else is refused. */
export const CONFIRMABLE_SOURCE_TYPES = ["active-problem", "operation"] as const;
export type ConfirmableSourceType = (typeof CONFIRMABLE_SOURCE_TYPES)[number];

export class ConfirmAnatomyDto {
  @ApiProperty({ enum: CONFIRMABLE_SOURCE_TYPES })
  @IsIn(CONFIRMABLE_SOURCE_TYPES as unknown as string[])
  sourceRecordType!: ConfirmableSourceType;

  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sourceRecordId!: string;

  /** Structure id of the reference model, e.g. "organ.liver" (the viewer sends the id it selected). */
  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(120)
  @Matches(/^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/, { message: "anatomyId must be a structure id such as organ.liver" })
  anatomyId!: string;
}
