import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { Lenient } from "../common/lenient-dto";
import { PrearrivalService } from "./prearrival.service";

@Lenient()
export class PrearrivalActDto {
  @ApiProperty({ enum: ["details", "consent", "on_my_way"] }) @IsIn(["details", "consent", "on_my_way"]) step!: "details" | "consent" | "on_my_way";
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(80) signerName?: string;
}

/** CM11 staff view (clinic.prearrival_checkin, OFF): today's secret-link checklist. New route only. */
@ApiTags("scheduling")
@ApiBearerAuth("bearer")
@Controller("scheduling/prearrival")
@UseGuards(JwtAuthGuard)
export class PrearrivalController {
  constructor(private readonly prearrival: PrearrivalService) {}

  @Get()
  @ApiOperation({ summary: "CM11: pre-arrival checklist for one branch and local date (flag OFF answers FEATURE_DISABLED)" })
  desk(@CurrentUser() u: JwtUser, @Query("clinicId") clinicId: string, @Query("date") date: string) {
    return this.prearrival.desk(requireTenantId(u), u, clinicId, date);
  }
}

/** CM11 patient page: hashed token, no sign-in. Flag OFF or an unknown token both answer "not found". */
@ApiTags("public")
@Controller("public/check-in")
export class PublicPrearrivalController {
  constructor(private readonly prearrival: PrearrivalService) {}

  @Get(":token")
  view(@Param("token") token: string) {
    return this.prearrival.publicView(token);
  }

  @Post(":token")
  @HttpCode(200)
  act(@Param("token") token: string, @Body() b: PrearrivalActDto) {
    return this.prearrival.publicAct(token, b.step, b.signerName);
  }
}
