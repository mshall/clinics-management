import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { RequiresFeature } from "../feature-flags/requires-feature.decorator";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { AcceptSubmissionDto, CreateRegistrationLinkDto, ListSubmissionsQueryDto, RejectSubmissionDto } from "./dto/registration.dto";
import { IdentityRateLimiter } from "./identity-rate-limiter.service";
import { RegistrationLinksService } from "./registration-links.service";
import { RegistrationSubmissionsService } from "./registration-submissions.service";
import { assertSelfRegistrationManager } from "./self-registration-access";

/**
 * Self-registration, staff side (QR links and the reception inbox). Roles: the ones that may register patients plus RECEPTIONIST by default
 * (G-XP-04 = 5A; revocable per user or role, see self-registration-access.ts), and the tab grants of the patients tab.
 * Accepting creates a NEW patient through the normal create path, or links to ONE existing patient staff picked: nothing is merged automatically.
 * Flag patients.self_registration gates the NEW actions (create or show a link, match, accept); listing, revoking and rejecting always work (OFF never hides data).
 */
@ApiTags("patient-identity")
@ApiBearerAuth("bearer")
@Controller("registration")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class RegistrationController {
  constructor(
    private readonly links: RegistrationLinksService,
    private readonly submissions: RegistrationSubmissionsService,
    private readonly nav: NavTabAccessService,
    private readonly limiter: IdentityRateLimiter,
  ) {}

  private async assertRegistrar(user: JwtUser) {
    await assertSelfRegistrationManager(this.nav, user);
  }

  @Post("links")
  @RequiresFeature("patients.self_registration")
  @ApiOperation({ summary: "Create a registration link for a branch (BRANCH_PERMANENT, or SESSION: short lived and single use). The response carries the signed token and URL for the QR code." })
  async createLink(@CurrentUser() user: JwtUser, @Body() body: CreateRegistrationLinkDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.links.create(tenantId, user, body);
  }

  @Get("links")
  @ApiOperation({ summary: "List registration links (status ACTIVE, REVOKED, USED, EXPIRED or KEY_RETIRED)" })
  @ApiOkResponse()
  async listLinks(@CurrentUser() user: JwtUser, @Query("clinicId") clinicId?: string) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.links.list(tenantId, user, clinicId);
  }

  @Get("links/:id")
  @RequiresFeature("patients.self_registration")
  @ApiOperation({ summary: "Show an active link again (re-signs the same link so the QR code can be displayed)" })
  async showLink(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.links.show(tenantId, user, id);
  }

  @Post("links/:id/revoke")
  @HttpCode(200)
  @ApiOperation({ summary: "Revoke a link: it stops working immediately" })
  async revokeLink(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.links.revoke(tenantId, user, id);
  }

  @Get("submissions")
  @ApiOperation({ summary: "Registration requests waiting for reception (default PENDING_REVIEW) and the pending count" })
  @ApiOkResponse()
  async listSubmissions(@CurrentUser() user: JwtUser, @Query() q: ListSubmissionsQueryDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.submissions.list(tenantId, user, q);
  }

  @Post("submissions/:id/match")
  @RequiresFeature("patients.self_registration")
  @HttpCode(200)
  @ApiOperation({ summary: "Run the identity matcher for one request (masked candidates). Matching runs only on staff request." })
  async matchSubmission(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    await this.limiter.enforce(`pid-match:u:${user.userId}`, 60, 60_000);
    return this.submissions.matchFor(tenantId, user, id);
  }

  @Post("submissions/:id/accept")
  @RequiresFeature("patients.self_registration")
  @HttpCode(200)
  @ApiOperation({ summary: "Accept a request: create a NEW patient (mode=create) or link to the existing patient staff picked (mode=link). Never merges." })
  async accept(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: AcceptSubmissionDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.submissions.accept(tenantId, user, id, body);
  }

  @Post("submissions/:id/reject")
  @HttpCode(200)
  @ApiOperation({ summary: "Reject a request; its form data is deleted" })
  async reject(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: RejectSubmissionDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.submissions.reject(tenantId, user, id, body.reason);
  }
}
