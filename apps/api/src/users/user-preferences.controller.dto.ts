import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Allow, IsOptional } from "class-validator";
import { Lenient } from "../common/lenient-dto";

/** Body of `put` (was an inline type, which class-validator cannot check). Unknown fields are ignored, as before. */
@Lenient()
export class UserPreferencesPutBodyDto {
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @Allow()
  keys?: unknown;
}

/** Body of the dashboard layout save; the controller rebuilds the layout from allow-listed parts. */
@Lenient()
export class DashboardLayoutPutBodyDto {
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @Allow()
  layout?: unknown;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Allow()
  revision?: unknown;
}
