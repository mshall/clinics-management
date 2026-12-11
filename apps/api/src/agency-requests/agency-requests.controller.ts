import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional } from "class-validator";
import { AuditService } from "../audit/audit.service";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { EntitlementGuard } from "../entitlements/entitlement.guard.contract";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator.contract";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { APPOINTMENTS_MUTATE_ROLES, APPOINTMENTS_VIEW_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";
import { AGENCY_REQUESTS_CLIENT, type AgencyRequestsClient } from "./agency-requests.client";

export class AgencyAnswerDto {
  @IsIn(["ACCEPTED", "DECLINED", "COMPLETED"]) status!: "ACCEPTED" | "DECLINED" | "COMPLETED";
  @IsOptional() @IsISO8601() scheduledAt?: string;
}

/** Visit requests from medical travel agencies (clinic.agency_requests, launch-locked OFF). Front-desk access: the appointments tab. */
@ApiTags("agency-requests")
@ApiBearerAuth("bearer")
@Controller("agency-requests")
@UseGuards(JwtAuthGuard, EntitlementGuard, FeatureGuard)
@RequiresEntitlement("mod_front_desk")
@RequiresFeature("clinic.agency_requests")
export class AgencyRequestsController {
  constructor(
    @Inject(AGENCY_REQUESTS_CLIENT) private readonly client: AgencyRequestsClient,
    private readonly nav: NavTabAccessService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Open requests from medical travel agencies that the patient agreed to" })
  @ApiOkResponse()
  async list(@CurrentUser() user: JwtUser): Promise<unknown> {
    const tenantId = requireTenantId(user);
    await this.nav.assertViewTab(user, "appointments", APPOINTMENTS_VIEW_ROLES, "No access to agency requests");
    return { items: await this.client.list(tenantId) };
  }

  @Post(":id/response")
  @HttpCode(200)
  @ApiOperation({ summary: "Accept, decline or complete an agency request. Accepting does not book an appointment." })
  @ApiOkResponse()
  async respond(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: AgencyAnswerDto): Promise<unknown> {
    const tenantId = requireTenantId(user);
    await this.nav.assertMutateTab(user, "appointments", APPOINTMENTS_MUTATE_ROLES, "No access to agency requests");
    await this.client.respond(tenantId, id, { status: body.status, ...(body.scheduledAt && body.status === "ACCEPTED" ? { scheduledAt: body.scheduledAt } : {}) });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "AGENCY_REQUEST_ANSWERED", resource: "AgencyRequest", resourceId: id, metadata: { status: body.status } });
    return { id, status: body.status };
  }
}
