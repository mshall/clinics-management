import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";
import { Lenient } from "../../common/lenient-dto";

/** Body of `POST care-pathways/instances`. */
@Lenient()
export class StartCarePathwayDto {
  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  patientId!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  code!: string;
}
