import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { hasAnyRole, isTenantOwnerPrincipal } from "../common/effective-roles";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { RequiresFeature } from "../feature-flags/requires-feature.decorator";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { PATIENT_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";
import { CreateRegistrationInviteDto, ListInvitesQueryDto, PutInviteTemplateDto } from "./dto/invite.dto";
import { RegistrationInvitesService } from "./registration-invites.service";

const TEMPLATE_ROLES = [UserRole.GROUP_ADMIN, UserRole.CLINIC_ADMIN, UserRole.BRANCH_MANAGER] as const;

/**
 * Registration links sent by WhatsApp, SMS or email (staff). Flag patients.whatsapp_onboarding gates sending and template edits (403 FEATURE_DISABLED when OFF);
 * listing and reading templates always work. The message holds only the clinic name and the secure link.
 */
@ApiTags("patient-identity")
@ApiBearerAuth("bearer")
@Controller("patients/registration")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class RegistrationInvitesController {
  constructor(private readonly invites: RegistrationInvitesService, private readonly nav: NavTabAccessService) {}

  private assertRegistrar(user: JwtUser) {
    return this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to manage patient registration");
  }

  @Post("invites")
  @RequiresFeature("patients.whatsapp_onboarding")
  @ApiOperation({ summary: "Send a patient a secure registration link by WhatsApp, SMS or email (falls back WhatsApp, SMS, email). The message carries only the clinic name and the link." })
  async create(@CurrentUser() user: JwtUser, @Body() body: CreateRegistrationInviteDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.invites.create(tenantId, user, body);
  }

  @Get("invites")
  @ApiOperation({ summary: "Invitations with their delivery and completion state (masked contact only)" })
  @ApiOkResponse()
  async list(@CurrentUser() user: JwtUser, @Query() q: ListInvitesQueryDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.invites.list(tenantId, user, q);
  }

  @Get("invite-templates")
  @ApiOperation({ summary: "Invite, reminder and completion message templates per channel (AR and EN). Wording is NEEDS_HUMAN until the clinic approves it." })
  @ApiOkResponse()
  async templates(@CurrentUser() user: JwtUser) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    return this.invites.listTemplates(tenantId);
  }

  @Put("invite-templates")
  @HttpCode(200)
  @RequiresFeature("patients.whatsapp_onboarding")
  @ApiOperation({ summary: "Edit one template. Only {{clinic}} and {{link}} are allowed; medical, document and demographic wording is refused." })
  async putTemplate(@CurrentUser() user: JwtUser, @Body() body: PutInviteTemplateDto) {
    const tenantId = requireTenantId(user);
    if (!(isTenantOwnerPrincipal(user) || hasAnyRole(user, TEMPLATE_ROLES))) throw new ForbiddenException("Only the clinic owner or an admin can edit message templates");
    return this.invites.putTemplate(tenantId, user, body);
  }
}
