import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { RequiresFeature } from "../feature-flags/requires-feature.decorator";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { PATIENT_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";
import { CreateKioskSessionDto } from "./kiosk.dto";
import { KioskService } from "./kiosk.service";

/**
 * Kiosk, staff side: enable a kiosk session on a branch tablet, end it, see the pending badge. Flag patients.kiosk gates creating a session (and the public kiosk);
 * listing and ending a session always work (OFF never traps a tablet in kiosk mode). Roles: the ones that may register patients.
 */
@ApiTags("patient-kiosk")
@ApiBearerAuth("bearer")
@Controller("kiosk")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class KioskController {
  constructor(private readonly kiosk: KioskService, private readonly nav: NavTabAccessService) {}

  private registrar(user: JwtUser) {
    return this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to manage kiosks");
  }

  @Post("sessions")
  @RequiresFeature("patients.kiosk")
  @ApiOperation({ summary: "Enable a kiosk session on a branch. The response carries the session secret ONCE and the kiosk URL (secret in the fragment)." })
  async create(@CurrentUser() user: JwtUser, @Body() body: CreateKioskSessionDto) {
    const tenantId = requireTenantId(user);
    await this.registrar(user);
    return this.kiosk.createSession(tenantId, user, body);
  }

  @Get("sessions")
  @ApiOperation({ summary: "Kiosk sessions of the branches in your scope (no secrets)" })
  @ApiOkResponse()
  async list(@CurrentUser() user: JwtUser, @Query("clinicId") clinicId?: string) {
    const tenantId = requireTenantId(user);
    await this.registrar(user);
    return this.kiosk.listSessions(tenantId, user, clinicId);
  }

  @Post("sessions/:id/revoke")
  @HttpCode(200)
  @ApiOperation({ summary: "End a kiosk session (the tablet stops working at once)" })
  async revoke(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    const tenantId = requireTenantId(user);
    await this.registrar(user);
    return this.kiosk.revokeSession(tenantId, user, id);
  }

  @Get("pending")
  @ApiOperation({ summary: "Pending kiosk requests (badge): counts, queue numbers and intent only. Review them in the registration requests inbox." })
  @ApiOkResponse()
  async pending(@CurrentUser() user: JwtUser) {
    const tenantId = requireTenantId(user);
    await this.registrar(user);
    await this.kiosk.expireStale(tenantId);
    return this.kiosk.pending(tenantId, user);
  }
}
