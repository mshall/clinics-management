import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { OnboardingChannel, OnboardingStage, UserRole } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { hasAnyRole, isTenantOwnerPrincipal } from "../common/effective-roles";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { RequiresFeature } from "../feature-flags/requires-feature.decorator";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { PATIENT_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";
import { fetchClinicScopeIds } from "../common/clinic-scope";
import { PrismaService } from "../prisma/prisma.service";
import { AnalyticsQueryDto, WizardOnboardingEventDto } from "./dto/onboarding.dto";
import { OnboardingAnalyticsService } from "./onboarding-analytics.service";
import { OnboardingEventsService } from "./onboarding-events.service";

const ANALYTICS_ROLES = [UserRole.GROUP_ADMIN, UserRole.CLINIC_ADMIN, UserRole.BRANCH_MANAGER] as const;

export function assertOnboardingAdmin(user: JwtUser): void {
  if (isTenantOwnerPrincipal(user) || hasAnyRole(user, ANALYTICS_ROLES)) return;
  throw new ForbiddenException("Only the clinic owner or an admin can see onboarding analytics");
}

/**
 * Onboarding analytics (aggregates only) and the registration wizard's event feed.
 * Flag patients.onboarding_analytics gates the READ endpoint; recording events is never gated so history is complete when the flag is switched on.
 */
@ApiTags("patient-identity")
@ApiBearerAuth("bearer")
@Controller("patients/onboarding")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class OnboardingAnalyticsController {
  constructor(
    private readonly analytics: OnboardingAnalyticsService,
    private readonly events: OnboardingEventsService,
    private readonly nav: NavTabAccessService,
    private readonly prisma: PrismaService,
  ) {}

  @Get("analytics")
  @RequiresFeature("patients.onboarding_analytics")
  @ApiOperation({ summary: "Onboarding analytics for a date range (UTC days) and optional branch: aggregates only, never individual patient data. Admin roles. Metric definitions: Docs/PATIENT_ONBOARDING_METRICS.md" })
  @ApiOkResponse()
  async summary(@CurrentUser() user: JwtUser, @Query() q: AnalyticsQueryDto) {
    const tenantId = requireTenantId(user);
    assertOnboardingAdmin(user);
    return this.analytics.summary(tenantId, user, q);
  }

  @Post("events")
  @HttpCode(202)
  @ApiOperation({ summary: "The registration wizard reports how a registration went (channel, stage, duration, match outcome, correction). No personal data is accepted; unknown fields are a 400." })
  async wizardEvent(@CurrentUser() user: JwtUser, @Body() body: WizardOnboardingEventDto) {
    const tenantId = requireTenantId(user);
    await this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to register patients");
    if (body.clinicId) {
      const scope = await fetchClinicScopeIds(this.prisma, tenantId, user);
      const ok = await this.prisma.clinic.findFirst({ where: { id: body.clinicId, tenantId, ...(scope ? { id: { in: scope } } : {}) }, select: { id: true } });
      if (!ok) throw new ForbiddenException("This branch is outside your scope");
    }
    await this.events.record({
      tenantId, clinicId: body.clinicId ?? null, channel: body.channel as OnboardingChannel, stage: body.stage as OnboardingStage,
      durationMs: body.durationMs, matchOutcome: body.matchOutcome, corrected: body.corrected, duplicateConfirmed: body.duplicateConfirmed,
      created: body.created, origin: "STANDALONE",
    });
    return { recorded: true };
  }
}
