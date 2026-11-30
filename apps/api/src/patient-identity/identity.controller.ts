import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { DEFAULT_ONBOARDING_POLICIES, assessCompleteness, type SexValue } from "@kiorex/patient-identity";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { fetchPatientListClinicScopeIds } from "../common/clinic-scope";
import { FeatureGuard } from "../feature-flags/feature.guard";
import { RequiresFeature } from "../feature-flags/requires-feature.decorator";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { PATIENT_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles";
import { PatientsService } from "../patients/patients.service";
import { PrismaService } from "../prisma/prisma.service";
import { CompletenessQueryDto, IdentityMatchBodyDto, IdOcrDraftBodyDto, InsuranceOcrDraftBodyDto, VoiceDraftBodyDto } from "./dto/identity.dto";
import { IdentityDraftsService } from "./identity-drafts.service";
import { IdentityMatchService } from "./identity-match.service";
import { IdentityRateLimiter } from "./identity-rate-limiter.service";
import { toIdentityRecord } from "./identity-core";
import { AuditService } from "../audit/audit.service";

/**
 * Patient identity (staff). Routes are fixed segments or "/:id/completeness" so they never collide with "GET /patients/:id".
 * Every route is tenant scoped and branch scoped like the patients list. Ordinary manual registration never calls any of these.
 * The audit interceptor skips these paths (their bodies carry search values); each handler records field names and counts only.
 */
@ApiTags("patient-identity")
@ApiBearerAuth("bearer")
@Controller("patients")
@UseGuards(JwtAuthGuard, FeatureGuard)
export class IdentityController {
  constructor(
    private readonly match: IdentityMatchService,
    private readonly drafts: IdentityDraftsService,
    private readonly limiter: IdentityRateLimiter,
    private readonly nav: NavTabAccessService,
    private readonly prisma: PrismaService,
    private readonly patients: PatientsService,
    private readonly audit: AuditService,
  ) {}

  @Post("identity/match")
  @HttpCode(200)
  @RequiresFeature("patients.identity_match")
  @ApiOperation({ summary: "Possible existing patients for the entered details: top 5 with outcome, score, reasons and masked identifiers (staff, tenant and branch scoped). A strong identifier is the only way to VERIFIED_EXISTING; name, date of birth and phone never verify. Format check only, not government verification." })
  @ApiOkResponse()
  async matchPatients(@CurrentUser() user: JwtUser, @Body() body: IdentityMatchBodyDto) {
    const tenantId = requireTenantId(user);
    await this.limiter.enforce(`pid-match:u:${user.userId}`, 60, 60_000);
    const res = await this.match.search(tenantId, user, { ...body, sex: body.sex as SexValue | undefined });
    // The search itself is audited WITHOUT its values: which fields were present and what came back.
    await this.audit.recordEvent({
      tenantId, actorId: user.userId, clinicId: null, action: "PATIENT_IDENTITY_SEARCH", resource: "PatientIdentity", resourceId: null,
      metadata: { fieldsPresent: Object.entries(body).filter(([, v]) => v !== undefined && v !== "").map(([k]) => k), candidateCount: res.candidates.length, outcome: res.outcome, topScore: res.candidates[0]?.score ?? null },
    });
    return res;
  }

  @Get(":id/completeness")
  @ApiOperation({ summary: "How complete a patient's identity is for a workflow (levels L1 to L4), using the default clinic onboarding policy" })
  @ApiOkResponse()
  async completeness(@CurrentUser() user: JwtUser, @Param("id") id: string, @Query() q: CompletenessQueryDto) {
    const tenantId = requireTenantId(user);
    const patient = await this.patients.getById(tenantId, id, user);
    const row = await this.prisma.patient.findFirst({
      where: { id, tenantId, deletedAt: null },
      select: { id: true, mrn: true, firstNameEn: true, lastNameEn: true, firstNameAr: true, lastNameAr: true, dob: true, gender: true, phone: true, nationalId: true },
    });
    const country = await this.match.marketCountry(tenantId);
    const record = { ...toIdentityRecord(row ?? { id, firstNameEn: patient.firstNameEn, lastNameEn: patient.lastNameEn }, country) };
    const policy = DEFAULT_ONBOARDING_POLICIES.clinic;
    const workflow = q.workflow && policy.workflows[q.workflow] ? q.workflow : policy.defaultWorkflow;
    return { patientId: id, workflow, policyVertical: policy.vertical, assessment: assessCompleteness(record, policy, workflow) };
  }

  private async assertRegistrar(user: JwtUser) {
    await this.nav.assertMutateTab(user, "patients", PATIENT_MUTATE_ROLES, "You are not allowed to register patients");
  }

  @Post("onboarding/draft/voice-text")
  @HttpCode(200)
  @RequiresFeature("patients.voice_draft")
  @ApiOperation({ summary: "DRAFT from a speech-to-text transcript (never writes a patient). Source VOICE_TRANSCRIPT_UNCONFIRMED; fields below 0.7 confidence are listed as uncertain; an age stays an age." })
  @ApiOkResponse()
  async voiceDraft(@CurrentUser() user: JwtUser, @Body() body: VoiceDraftBodyDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    await this.limiter.enforce(`pid-draft:u:${user.userId}`, 30, 60_000);
    return this.drafts.fromVoice(tenantId, user, body);
  }

  @Post("onboarding/draft/id-ocr")
  @HttpCode(200)
  @RequiresFeature("patients.id_ocr_draft")
  @ApiOperation({ summary: "DRAFT from recognised Egyptian ID card text lines (never writes a patient or stores an image). Source OCR_UNCONFIRMED." })
  @ApiOkResponse()
  async idOcrDraft(@CurrentUser() user: JwtUser, @Body() body: IdOcrDraftBodyDto) {
    const tenantId = requireTenantId(user);
    await this.assertRegistrar(user);
    await this.limiter.enforce(`pid-draft:u:${user.userId}`, 30, 60_000);
    return this.drafts.fromIdOcr(tenantId, user, body);
  }

  @Post("onboarding/draft/insurance-ocr")
  @HttpCode(200)
  @RequiresFeature("patients.id_ocr_draft")
  @ApiOperation({ summary: "DRAFT from recognised insurance card text lines. Source SCANNED_NOT_VERIFIED: nothing is checked with an insurer." })
  @ApiOkResponse()
  async insuranceOcrDraft(@CurrentUser() user: JwtUser, @Body() body: InsuranceOcrDraftBodyDto) {
    requireTenantId(user);
    await this.assertRegistrar(user);
    await this.limiter.enforce(`pid-draft:u:${user.userId}`, 30, 60_000);
    return this.drafts.fromInsuranceOcr(user, body);
  }
}
