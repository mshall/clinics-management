import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Allow, IsOptional } from "class-validator";
import { Lenient } from "../common/lenient-dto";

/** Body of `putSignInMethod` (was an inline type, which class-validator cannot check). Unknown fields are ignored, as before. */
@Lenient()
export class AdminPutSignInMethodBodyDto {
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @Allow()
  defaultSignInMethod?: unknown;
}

/** Body of `putErxSettings`: `erxValidityDays` is a whole number 1 to 90, or null to clear it; the service validates the range. */
@Lenient()
export class AdminPutErxSettingsBodyDto {
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 90 })
  @IsOptional()
  @Allow()
  erxValidityDays?: unknown;
}
