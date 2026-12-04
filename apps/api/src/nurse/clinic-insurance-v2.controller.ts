import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, MaxLength } from "class-validator";
import { Type } from "class-transformer";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { Lenient } from "../common/lenient-dto";
import { WcInsuranceV2Service } from "./wc-insurance-v2.service";

@Lenient()
export class PayerPlanDto {
  @ApiPropertyOptional({ type: String, description: "short code, unique per payer" }) @IsOptional() @IsString() @MaxLength(40) planRef?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(120) nameEn?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(120) nameAr?: string;
  @ApiPropertyOptional({ type: Number, description: "0-10000 basis points" }) @IsOptional() @Type(() => Number) @IsInt() coverageBps?: number;
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() copayMinor?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) @IsOptional() annualLimitMinor?: number | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() preauthRequired?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() excludedServices?: string[];
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() active?: boolean;
}

@Lenient()
export class PlanPriceDto {
  @ApiPropertyOptional({ type: String }) @IsString() catalogItemId!: string;
  @ApiPropertyOptional({ type: Number }) @Type(() => Number) @IsInt() amountMinor!: number;
  @ApiPropertyOptional({ type: String, format: "date" }) @IsString() effectiveFrom!: string;
  @ApiPropertyOptional({ type: String, format: "date", nullable: true }) @IsOptional() @IsString() effectiveTo?: string | null;
}

@Lenient()
export class PlanEstimateDto {
  @ApiPropertyOptional({ type: String }) @IsString() patientId!: string;
  @ApiPropertyOptional({ type: String }) @IsString() planId!: string;
  @ApiPropertyOptional({ type: String }) @IsString() catalogItemId!: string;
  @ApiPropertyOptional({ type: String, format: "date" }) @IsOptional() @IsString() on?: string;
}

@Lenient()
export class CoverageCheckDto {
  @ApiPropertyOptional({ enum: ["MANUAL", "MOCK"] }) @IsString() mode!: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() manual?: { status: string; coveragePercent?: number; copayMinor?: number };
  @ApiPropertyOptional({ type: String, format: "date" }) @IsOptional() @IsString() validUntil?: string;
}

@Lenient()
export class DenialWorkDto {
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() reasonCode?: string | null;
  @ApiPropertyOptional({ enum: ["OPEN", "IN_PROGRESS", "APPEALED", "WRITTEN_OFF", "CLOSED"] }) @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() note?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() assignedToUserId?: string | null;
}

/** CM06 (clinic.insurance_v2, OFF): plan registry, plan prices, estimate by plan, coverage at booking and check-in, denial work queue. New routes only. */
@ApiTags("clinic-wc")
@ApiBearerAuth("bearer")
@Controller("clinic/insurance-v2")
@UseGuards(JwtAuthGuard)
export class ClinicInsuranceV2Controller {
  constructor(private readonly v2: WcInsuranceV2Service) {}

  @Get("plans")
  @ApiOperation({ summary: "CM06: payers and their plans (a default plan is created for a payer without one)" })
  registry(@CurrentUser() u: JwtUser) {
    return this.v2.registry(requireTenantId(u));
  }

  @Post("payers/:payerCompanyId/plans")
  createPlan(@CurrentUser() u: JwtUser, @Param("payerCompanyId") payerCompanyId: string, @Body() b: PayerPlanDto) {
    return this.v2.createPlan(requireTenantId(u), u, payerCompanyId, b);
  }

  @Patch("plans/:planId")
  updatePlan(@CurrentUser() u: JwtUser, @Param("planId") planId: string, @Body() b: PayerPlanDto) {
    return this.v2.updatePlan(requireTenantId(u), u, planId, b);
  }

  @Post("plans/:planId/prices")
  setPrice(@CurrentUser() u: JwtUser, @Param("planId") planId: string, @Body() b: PlanPriceDto) {
    return this.v2.setPlanPrice(requireTenantId(u), u, planId, b);
  }

  @Post("estimate")
  @ApiOperation({ summary: "CM06: payer and patient share for one service under a plan (read only)" })
  estimate(@CurrentUser() u: JwtUser, @Body() b: PlanEstimateDto) {
    return this.v2.estimate(requireTenantId(u), b);
  }

  @Get("patients/:patientId/coverage")
  @ApiOperation({ summary: "CM06: primary card and eligibility answer for a date (booking and check-in)" })
  coverage(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string, @Query("on") on?: string) {
    return this.v2.coverage(requireTenantId(u), patientId, on);
  }

  @Post("patients/:patientId/coverage/check")
  @ApiOperation({ summary: "CM06: record an eligibility answer for the primary card (MANUAL or MOCK; REAL refused)" })
  check(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string, @Body() b: CoverageCheckDto) {
    return this.v2.checkCoverage(requireTenantId(u), u, patientId, b);
  }

  @Get("denials")
  @ApiOperation({ summary: "CM06: denial work queue over rejected claim lines, with ageing" })
  denials(@CurrentUser() u: JwtUser, @Query("status") status?: string, @Query("bucket") bucket?: string) {
    return this.v2.denialQueue(requireTenantId(u), u, { status, bucket });
  }

  @Patch("denials/:claimLineId")
  @ApiOperation({ summary: "CM06: code, assign, note or move a denial (the claim line itself is not changed)" })
  work(@CurrentUser() u: JwtUser, @Param("claimLineId") claimLineId: string, @Body() b: DenialWorkDto) {
    return this.v2.workDenial(requireTenantId(u), u, claimLineId, b);
  }
}
