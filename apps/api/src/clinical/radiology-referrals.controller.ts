import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { EntitlementGuard } from "../entitlements/entitlement.guard.contract";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator.contract";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { RequiresScope, ScopeGuard } from "../scope-of-practice/scope-of-practice-public.contract";
import { clientIpOf } from "../common/http-hardening";
import { RadiologyReferralsService } from "./radiology-referrals.service";
import { AmendRadiologyReferralDto, CancelRadiologyReferralDto, CreateRadiologyReferralDto, IssueRadiologyReferralDto, UpdateRadiologyReferralDto } from "./radiology-referrals.dto";
import { logRxAccess, RxVerifyRateLimitGuard, RxVerifyThrottle } from "./rx-verify-throttle";

/** Electronic radiology referrals (Radiology programme, Clinic half). */
@ApiTags("radiology-referrals")
@ApiBearerAuth("bearer")
@Controller("clinical/radiology-referrals")
@UseGuards(JwtAuthGuard, EntitlementGuard, FeatureGuard, ScopeGuard)
@RequiresEntitlement("mod_clinical")
export class RadiologyReferralsController {
  constructor(private readonly referrals: RadiologyReferralsService) {}

  @Get()
  @ApiOperation({ summary: "Radiology referrals (with the latest issued version and its expiry)" })
  list(@CurrentUser() user: JwtUser, @Query("patientId") patientId?: string, @Query("encounterId") encounterId?: string, @Query("status") status?: string) {
    return this.referrals.list(requireTenantId(user), { patientId, encounterId, status });
  }

  @Post()
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Create a DRAFT electronic radiology referral (modality, requested examinations, clinical question)" })
  create(@CurrentUser() user: JwtUser, @Body() body: CreateRadiologyReferralDto) {
    return this.referrals.createDraft(requireTenantId(user), user, body);
  }

  @Get(":id")
  @ApiOperation({ summary: "Referral with its snapshot versions (digest, state, integrity)" })
  one(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.referrals.get(requireTenantId(user), id);
  }

  @Patch(":id")
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Edit a draft (not yet issued)" })
  update(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: UpdateRadiologyReferralDto) {
    return this.referrals.updateDraft(requireTenantId(user), user, id, body);
  }

  @Post(":id/issue")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @RequiresFeature("clinic.radiology_referral_handoff")
  @ApiOperation({ summary: "Issue the referral: verified prescriber (fail-closed), patient consent, duplicate check, immutable snapshot, RadiologyReferralIssued on the outbox. Idempotent. The opaque reference is in the response only, never in an event" })
  issue(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: IssueRadiologyReferralDto) {
    return this.referrals.issue(requireTenantId(user), user, id, { acknowledgeDuplicates: body?.acknowledgeDuplicates });
  }

  @Post(":id/amend")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @RequiresFeature("clinic.radiology_referral_handoff")
  @ApiOperation({ summary: "Amend an issued referral: version N+1, version N superseded, its reference revoked, RadiologyReferralSuperseded + RadiologyReferralIssued" })
  amend(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: AmendRadiologyReferralDto) {
    return this.referrals.amend(requireTenantId(user), user, id, body);
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Cancel a referral with a closed reason code: reference revoked for real, RadiologyReferralCancelled emitted. Idempotent" })
  cancel(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: CancelRadiologyReferralDto) {
    return this.referrals.cancel(requireTenantId(user), user, id, body);
  }
}

@ApiTags("public")
@Controller("public/radiology-referrals/verify")
@UseGuards(RxVerifyRateLimitGuard)
export class PublicRadiologyReferralVerifyController {
  constructor(
    private readonly referrals: RadiologyReferralsService,
    private readonly throttle: RxVerifyThrottle,
  ) {}

  @Get(":token")
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Public verification of an issued radiology referral version by its opaque reference (no auth; throttled; uniform 404; no more PHI than initials and examination names)" })
  async verify(@Param("token") token: string, @Req() req: object) {
    const ip = clientIpOf(req);
    try {
      const r = await this.referrals.verifyPublic(token);
      logRxAccess("verify", `RADIOLOGY_${r.status}`, token, ip);
      return r;
    } catch (e) {
      if (e instanceof NotFoundException) {
        await this.throttle.recordMiss(ip);
        logRxAccess("verify", "RADIOLOGY_NOT_FOUND", token, ip);
      }
      throw e;
    }
  }
}
