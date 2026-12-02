import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { RequiresFeature } from "../feature-flags/requires-feature.decorator";
import { IdentityRateLimiter } from "../patient-identity/identity-rate-limiter.service";
import { normalizeIdempotencyKey } from "../patients/patient-create-idempotency.service";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { PATIENT_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";
import { OfflineDraftSyncDto } from "./offline-drafts.dto";
import { OfflineDraftsService } from "./offline-drafts.service";

/** Offline registration drafts: the sync endpoint the web queue calls on reconnect. Only users who may register patients; flag patients.offline_drafts. */
@ApiTags("patient-offline-drafts")
@ApiBearerAuth("bearer")
@Controller("patients/offline-drafts")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class OfflineDraftsController {
  constructor(private readonly drafts: OfflineDraftsService, private readonly nav: NavTabAccessService, private readonly limiter: IdentityRateLimiter) {}

  @Post("sync")
  @HttpCode(200)
  @RequiresFeature("patients.offline_drafts")
  @ApiOperation({ summary: "Sync one provisional registration made offline. Requires an Idempotency-Key header (one per draft). 200 CREATED | REPLAYED | NEEDS_REVIEW; a possible match or conflict is NEVER merged, the draft goes to needs review." })
  @ApiOkResponse()
  async sync(@CurrentUser() user: JwtUser, @Body() body: OfflineDraftSyncDto, @Headers("idempotency-key") idem?: string) {
    const tenantId = requireTenantId(user);
    await this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to register patients");
    const key = normalizeIdempotencyKey(idem);
    if (!key) throw new BadRequestException({ code: "IDEMPOTENCY_KEY_REQUIRED", message: "An Idempotency-Key header is required" });
    await this.limiter.enforce(`pid-offline-sync:u:${user.userId}`, 120, 60_000);
    return this.drafts.sync(tenantId, user, key, body);
  }
}
