import { BadRequestException, Controller, Get, Param, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { NurseWorkforceService } from "./nurse-workforce.service";

/**
 * V5 Part 9 §90/§92 and V5.1 workforce. READ-ONLY proposals: nothing is assigned, paid or filed here.
 * Each route has its own launch-locked flag (OFF = 403): `nurse.replacement_suggestions`, `nurse.payroll_draft`.
 */
@ApiTags("nurse")
@ApiBearerAuth("bearer")
@Controller("nurse/workforce")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class NurseWorkforceController {
  constructor(private readonly workforce: NurseWorkforceService) {}

  @Get("visits/:visitId/replacements")
  @RequiresFeature("nurse.replacement_suggestions")
  replacements(@CurrentUser() u: JwtUser, @Param("visitId") visitId: string) {
    return this.workforce.replacements(requireTenantId(u), u, visitId);
  }

  @Get("payroll-draft")
  @RequiresFeature("nurse.payroll_draft")
  payrollDraft(@CurrentUser() u: JwtUser, @Query("from") from: string, @Query("to") to: string, @Query("overtimeAfterMinutes") ot?: string, @Query("overtimeBps") bps?: string) {
    const f = new Date(from);
    const t = new Date(to);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw new BadRequestException("Invalid from/to");
    const num = (v?: string) => (v === undefined || v === "" ? undefined : Number(v));
    const a = num(ot);
    const b = num(bps);
    if ((a !== undefined && !(a >= 0)) || (b !== undefined && !(b >= 10000 && b <= 30000))) throw new BadRequestException("Invalid overtime settings");
    return this.workforce.payrollDraft(requireTenantId(u), u, f, t, { ...(a !== undefined ? { overtimeAfterMinutes: a } : {}), ...(b !== undefined ? { overtimeBps: b } : {}) });
  }
}
