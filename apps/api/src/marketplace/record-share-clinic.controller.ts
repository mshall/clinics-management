import { Body, Controller, Get, Param, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { FeatureGuard } from "../feature-flags/feature-flags-public";
import { RecordShareService } from "./record-share.service";
import { RecordShareClinicPutRecordShareConsentBodyDto } from "./record-share-clinic.controller.dto";

/** KX-11 — clinic UI toggles (kept out of PatientsModule to avoid Nest import cycles). */
@ApiTags("patients")
@ApiBearerAuth("bearer")
@Controller("patients")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class RecordShareClinicController {
  constructor(private readonly recordShare: RecordShareService) {}

  @Get(":id/record-share-consent")
  @ApiOperation({ summary: "KX-11 — record-share consent scopes for the patient app" })
  getRecordShareConsent(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.recordShare.listForPatient(requireTenantId(user), id);
  }

  // clinic.record_share_patient_app OFF blocks only NEW grants (checked in the service). A revocation always passes: consent withdrawal is a safety
  // control, never a flag (ADR-025). The route-level @RequiresFeature used to refuse revocations too (403 with the flag off).
  @Put(":id/record-share-consent")
  @ApiOperation({ summary: "KX-11 — update record-share consent scopes" })
  putRecordShareConsent(
    @CurrentUser() user: JwtUser,
    @Param("id") id: string,
    @Body() body: RecordShareClinicPutRecordShareConsentBodyDto,
  ) {
    return this.recordShare.upsertFromClinic(requireTenantId(user), id, body?.consents ?? []);
  }
}
