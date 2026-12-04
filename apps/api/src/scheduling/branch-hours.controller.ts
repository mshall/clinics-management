import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, ValidateNested } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { Lenient } from "../common/lenient-dto";
import { BranchHoursService } from "./branch-hours.service";

@Lenient()
export class BranchWeekdayHoursDto {
  @ApiProperty({ type: Number, description: "1 = Monday ... 7 = Sunday" }) @Type(() => Number) @IsInt() weekday!: number;
  @ApiPropertyOptional({ type: String, example: "09:00" }) @IsOptional() @IsString() opensAt?: string;
  @ApiPropertyOptional({ type: String, example: "17:00", description: "00:00 = until the end of the day" }) @IsOptional() @IsString() closesAt?: string;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() closed?: boolean;
}

@Lenient()
export class BranchHoursBodyDto {
  @ApiProperty({ type: [BranchWeekdayHoursDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => BranchWeekdayHoursDto) rows!: BranchWeekdayHoursDto[];
}

@Lenient()
export class BranchExceptionBodyDto {
  @ApiPropertyOptional({ type: String, nullable: true, description: "omit for every branch of the organisation" }) @IsOptional() @IsString() clinicId?: string | null;
  @ApiProperty({ type: String, format: "date" }) @IsString() startDate!: string;
  @ApiPropertyOptional({ type: String, format: "date" }) @IsOptional() @IsString() endDate?: string;
  @ApiProperty({ enum: ["CLOSED", "SPECIAL_HOURS"] }) @IsIn(["CLOSED", "SPECIAL_HOURS"]) kind!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() opensAt?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() closesAt?: string;
  @ApiProperty({ type: String }) @IsString() @MaxLength(120) label!: string;
}

/** CM03 (clinic.branch_hours_v2, OFF): branch weekday hours and the holiday/closure/special-hours calendar. New routes only. */
@ApiTags("scheduling")
@ApiBearerAuth("bearer")
@Controller("scheduling/branch-hours")
@UseGuards(JwtAuthGuard)
export class BranchHoursController {
  constructor(private readonly hours: BranchHoursService) {}

  @Get(":clinicId")
  get(@CurrentUser() u: JwtUser, @Param("clinicId") clinicId: string) {
    return this.hours.get(requireTenantId(u), clinicId);
  }

  @Put(":clinicId/hours")
  @ApiOperation({ summary: "CM03: replace the branch's weekday hours (an omitted weekday is not constrained)" })
  setHours(@CurrentUser() u: JwtUser, @Param("clinicId") clinicId: string, @Body() b: BranchHoursBodyDto) {
    return this.hours.setHours(requireTenantId(u), u, clinicId, b.rows);
  }

  @Get(":clinicId/conflicts")
  @ApiOperation({ summary: "CM03: booked appointments that now fall in closed time (listed for staff, never cancelled)" })
  conflicts(@CurrentUser() u: JwtUser, @Param("clinicId") clinicId: string, @Query("days") days?: string) {
    return this.hours.conflicts(requireTenantId(u), clinicId, days ? Number(days) : undefined);
  }

  @Post("exceptions")
  addException(@CurrentUser() u: JwtUser, @Body() b: BranchExceptionBodyDto) {
    return this.hours.addException(requireTenantId(u), u, b);
  }

  @Delete("exceptions/:id")
  @HttpCode(200)
  removeException(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.hours.removeException(requireTenantId(u), u, id);
  }
}
