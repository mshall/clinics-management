import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { hasAnyRole } from "../common/effective-roles";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { PATIENT_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";
import { EmergencyLinkDto, EmergencyRegisterDto } from "./emergency.dto";
import { EmergencyService } from "./emergency.service";

/** Clinical staff may open an emergency chart even without the patients-tab mutate grant: care is never blocked on paperwork. */
const EMERGENCY_OPENERS: UserRole[] = [UserRole.PHYSICIAN, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.CLINIC_ASSISTANT, UserRole.CLINIC_ADMIN, UserRole.BRANCH_MANAGER, UserRole.GROUP_ADMIN];

/** Emergency / provisional patients. Fixed segments under /patients/emergency (no collision with "GET /patients/:id"). Deliberately NOT behind a feature flag: it must never be switched off. */
@ApiTags("patient-emergency")
@ApiBearerAuth("bearer")
@Controller("patients/emergency")
@UseGuards(JwtAuthGuard)
export class EmergencyController {
  constructor(private readonly emergency: EmergencyService, private readonly nav: NavTabAccessService) {}

  @Post()
  @ApiOperation({ summary: "Emergency registration: sex and an age estimate, or nothing. Flagged isEmergency, profileComplete=false; never blocks check-in or an encounter." })
  async register(@CurrentUser() user: JwtUser, @Body() body: EmergencyRegisterDto) {
    const tenantId = requireTenantId(user);
    if (!hasAnyRole(user, EMERGENCY_OPENERS)) throw new ForbiddenException("Your role cannot open an emergency registration");
    return this.emergency.register(tenantId, user, body);
  }

  @Get("reconciliation")
  @ApiOperation({ summary: "Emergency registrations still waiting to be matched with a full record" })
  @ApiOkResponse()
  async list(@CurrentUser() user: JwtUser) {
    const tenantId = requireTenantId(user);
    await this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to reconcile patients");
    return this.emergency.reconciliation(tenantId, user);
  }

  @Post(":id/link")
  @HttpCode(200)
  @ApiOperation({ summary: "Staff action: merge an emergency chart into the full record they identified. Never automatic." })
  async link(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: EmergencyLinkDto) {
    const tenantId = requireTenantId(user);
    await this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to reconcile patients");
    return this.emergency.link(tenantId, user, id, body.patientId);
  }
}
