import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { EntitlementGuard } from "../entitlements/entitlement.guard.contract";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator.contract";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { ConfirmAnatomyDto } from "./health-twin.dto";
import { HealthTwinService } from "./health-twin.service";

@ApiTags("health-twin")
@ApiBearerAuth("bearer")
@Controller("patients/:patientId/health-twin")
@UseGuards(JwtAuthGuard, EntitlementGuard, FeatureGuard)
@RequiresEntitlement("mod_clinical")
@RequiresFeature("clinic.health_twin_marks")
export class HealthTwinController {
  constructor(private readonly twin: HealthTwinService) {}

  @Get("marks")
  @ApiOperation({ summary: "Source-coded and clinician-confirmed body locations of one patient's records" })
  marks(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string) {
    return this.twin.marks(requireTenantId(user), user, patientId);
  }

  @Post("confirmations")
  @ApiOperation({ summary: "A clinician confirms the body location of one source record" })
  confirm(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string, @Body() body: ConfirmAnatomyDto) {
    return this.twin.confirm(requireTenantId(user), user, patientId, body);
  }

  @Delete("confirmations/:confirmationId")
  @ApiOperation({ summary: "Withdraw a confirmed body location (kept in history)" })
  withdraw(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string, @Param("confirmationId") confirmationId: string) {
    return this.twin.withdraw(requireTenantId(user), user, patientId, confirmationId);
  }
}
