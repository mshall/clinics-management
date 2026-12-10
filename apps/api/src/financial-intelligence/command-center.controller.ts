import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsInt, IsObject, IsOptional, Max, Min, ValidateIf } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { EntitlementGuard } from "../entitlements/entitlement.guard.contract";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator.contract";
import { CommandCenterService } from "./command-center.service";
import { ClinicAccountingService } from "./clinic-accounting.service";

class FiCommandDto {
  @ApiProperty({ type: Object }) @IsObject() command!: Record<string, unknown>;
  @ApiProperty() @IsInt() @Min(1) expectedVersion!: number;
}

class FiSimulateDto {
  @ApiProperty({ type: Object }) @IsObject() change!: Record<string, unknown>;
  @ApiProperty({ type: Object, required: false }) @IsOptional() @IsObject() assumptions?: Record<string, number>;
}

class FiServiceCostDto {
  @ApiProperty({ type: Number, nullable: true, description: "Minor units; null clears the cost (unknown)" })
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(100_000_000_00)
  directCostMinor!: number | null;
}

@ApiTags("financial-intelligence")
@ApiBearerAuth("bearer")
@Controller("fi")
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresEntitlement("mod_reports")
export class CommandCenterController {
  constructor(
    private readonly commandCenter: CommandCenterService,
    private readonly accounting: ClinicAccountingService,
  ) {}

  @Get("accounting/journal")
  @ApiOperation({ summary: "Management accounting journal (ADR-113), computed read-only (404 unless CLINIC_ACCOUNTING_MAP_ENABLED=true); owner or group admin" })
  journal(@CurrentUser() user: JwtUser, @Query("from") from?: string, @Query("to") to?: string) {
    return this.accounting.journal(requireTenantId(user), user, { from, to });
  }

  @Get("command-center")
  @ApiOperation({ summary: "Organisation command center (404 unless CLINIC_COMMAND_CENTER_ENABLED=true); owner or group admin" })
  @ApiOkResponse()
  get(@CurrentUser() user: JwtUser, @Query("from") from?: string, @Query("to") to?: string, @Query("currency") currency?: string, @Query("locale") locale?: string) {
    return this.commandCenter.get(requireTenantId(user), user, { from, to, currency, locale });
  }

  @Put("services/:id/direct-cost")
  @ApiOperation({ summary: "Enter or clear the direct cost of one delivery of a service" })
  serviceCost(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: FiServiceCostDto) {
    return this.commandCenter.setDirectCost(requireTenantId(user), user, id, body.directCostMinor);
  }

  @Get("actions/:id/verification")
  @ApiOperation({ summary: "Re-check an action against source records" })
  verification(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.commandCenter.verification(requireTenantId(user), user, id);
  }

  @Post("simulate")
  @HttpCode(200)
  @ApiOperation({ summary: "One-period scenario estimate; changes nothing" })
  simulate(@CurrentUser() user: JwtUser, @Body() body: FiSimulateDto) {
    return this.commandCenter.simulate(requireTenantId(user), user, body);
  }

  @Get("briefing")
  @ApiOperation({ summary: "Preview of the daily or weekly briefing; nothing is sent" })
  briefing(@CurrentUser() user: JwtUser, @Query("period") period?: string, @Query("locale") locale?: string) {
    return this.commandCenter.briefing(requireTenantId(user), user, { period, locale });
  }

  @Post("detect")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the shared detectors and record new findings as actions" })
  detect(@CurrentUser() user: JwtUser, @Query("from") from?: string, @Query("to") to?: string, @Query("currency") currency?: string) {
    return this.commandCenter.detect(requireTenantId(user), user, { from, to, currency });
  }

  @Get("actions")
  actions(@CurrentUser() user: JwtUser) {
    return this.commandCenter.actions(requireTenantId(user), user);
  }

  @Get("actions/:id/events")
  events(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.commandCenter.events(requireTenantId(user), user, id);
  }

  @Post("actions/:id/commands")
  @HttpCode(200)
  command(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: FiCommandDto) {
    return this.commandCenter.command(requireTenantId(user), user, id, body);
  }
}
