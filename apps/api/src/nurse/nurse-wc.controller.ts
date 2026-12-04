import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { memoryStorage } from "multer";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { MEDIA_ROUTE_LIMIT } from "../clinical/clinical-media";
import { recordInstrumentLicence } from "../clinical/instruments/instrument-licences";
import { PrismaService } from "../prisma/prisma.service";
import { AssessmentsService } from "./assessments.service";
import { IncidentsService } from "./incidents.service";
import { AmendVisitRecordBodyDto, AssessmentEscalationBodyDto, CloseCareTaskBodyDto, CloseWoundBodyDto, CreateWoundBodyDto, MeasureWoundBodyDto, RecordAssessmentBodyDto, RecordInstrumentLicenceBodyDto, ReportIncidentBodyDto, UpdateIncidentReviewBodyDto } from "./nurse-wc.controller.dto";
import { VisitRecordAmendmentsService } from "./visit-record-amendments.service";
import { WoundsService } from "./wounds.service";
import type { Answers } from "../clinical/instruments/instruments";

/**
 * Wave 2 world-class Nurse rows (contracts 1.56.0): N01 assessments, N02 wound care, N05 incident register, N06 visit record amendments.
 * Every route is a Nurse-edition feature: flagged rows check their org-scoped flag in the service (general clinics: 403 FEATURE_DISABLED); the safety and
 * record-integrity rows have no flag (ADR-025) and check the edition (general clinics: 403 NURSE_EDITION_REQUIRED).
 */
@ApiTags("nurse")
@ApiBearerAuth("bearer")
@Controller("nurse")
@UseGuards(JwtAuthGuard)
export class NurseWcController {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly amendments: VisitRecordAmendmentsService,
    private readonly assessments: AssessmentsService,
    private readonly wounds: WoundsService,
    private readonly prisma: PrismaService,
  ) {}

  // ---- N05 incident register (no flag, safety) ----
  @Post("incidents")
  @ApiOperation({ summary: "N05: report an incident (fall, medication error, near miss...)" })
  reportIncident(@CurrentUser() u: JwtUser, @Body() b: ReportIncidentBodyDto) {
    return this.incidents.report(requireTenantId(u), u, b);
  }

  @Get("incidents")
  listIncidents(@CurrentUser() u: JwtUser, @Query("status") status?: string, @Query("category") category?: string, @Query("patientId") patientId?: string) {
    return this.incidents.list(requireTenantId(u), { status, category, patientId });
  }

  @Get("incidents/:id")
  getIncident(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.incidents.get(requireTenantId(u), id);
  }

  @Post("incidents/:id/review")
  @HttpCode(200)
  @ApiOperation({ summary: "N05: a manager who did not report it starts the review" })
  startReview(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.incidents.startReview(requireTenantId(u), u, id);
  }

  @Post("incidents/:id/review/update")
  @HttpCode(200)
  updateReview(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: UpdateIncidentReviewBodyDto) {
    return this.incidents.updateReview(requireTenantId(u), u, id, b);
  }

  @Post("incidents/:id/close")
  @HttpCode(200)
  closeIncident(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.incidents.close(requireTenantId(u), u, id);
  }

  // ---- N06 amendments (no flag, record integrity) ----
  @Post("visits/:appointmentId/record/amendments")
  @ApiOperation({ summary: "N06: amend a signed visit record (versioned; the original stays visible; reason mandatory)" })
  amend(@CurrentUser() u: JwtUser, @Param("appointmentId") appointmentId: string, @Body() b: AmendVisitRecordBodyDto) {
    return this.amendments.amend(requireTenantId(u), u, appointmentId, b);
  }

  @Get("visits/:appointmentId/record/amendments")
  amendmentHistory(@CurrentUser() u: JwtUser, @Param("appointmentId") appointmentId: string) {
    return this.amendments.history(requireTenantId(u), appointmentId);
  }

  // ---- N01 assessments (nurse.assessments) ----
  @Get("assessments/instruments")
  instruments(@CurrentUser() u: JwtUser) {
    return this.assessments.catalogue(requireTenantId(u));
  }

  @Post("assessments")
  @ApiOperation({ summary: "N01: record a scored assessment; triggered prompts add care tasks; a critical prompt needs an escalation entry before signing" })
  recordAssessment(@CurrentUser() u: JwtUser, @Body() b: RecordAssessmentBodyDto) {
    return this.assessments.record(requireTenantId(u), u, { ...b, answers: b.answers as Answers });
  }

  @Get("patients/:patientId/assessments")
  listAssessments(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string, @Query("instrument") instrument?: string) {
    return this.assessments.list(requireTenantId(u), patientId, instrument);
  }

  @Post("assessments/:id/escalation")
  @HttpCode(200)
  escalateAssessment(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: AssessmentEscalationBodyDto) {
    return this.assessments.escalate(requireTenantId(u), u, id, b);
  }

  @Get("patients/:patientId/care-tasks")
  careTasks(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string, @Query("status") status?: string) {
    return this.assessments.tasks(requireTenantId(u), patientId, status || "OPEN");
  }

  @Post("care-tasks/:id/close")
  @HttpCode(200)
  closeCareTask(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: CloseCareTaskBodyDto) {
    return this.assessments.closeTask(requireTenantId(u), u, id, b.status);
  }

  /** Platform super admin: licence evidence for an instrument that needs one (human gate). */
  @Post("assessments/instruments/:code/licence")
  @ApiOperation({ summary: "Platform super admin: record the licence clearance (evidence reference) of an instrument that needs one" })
  recordLicence(@CurrentUser() u: JwtUser, @Param("code") code: string, @Body() b: RecordInstrumentLicenceBodyDto) {
    return recordInstrumentLicence(this.prisma, u, code, b);
  }

  // ---- N02 wound care (nurse.wound_care) ----
  @Post("wounds")
  createWound(@CurrentUser() u: JwtUser, @Body() b: CreateWoundBodyDto) {
    return this.wounds.create(requireTenantId(u), u, b);
  }

  @Get("patients/:patientId/wounds")
  listWounds(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string) {
    return this.wounds.list(requireTenantId(u), patientId);
  }

  @Post("wounds/:id/measurements")
  measureWound(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: MeasureWoundBodyDto) {
    return this.wounds.measure(requireTenantId(u), u, id, b);
  }

  @Post("wounds/:id/measurements/:measurementId/photos")
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MEDIA_ROUTE_LIMIT.CLINICAL_PHOTO } }))
  addWoundPhoto(@CurrentUser() u: JwtUser, @Param("id") id: string, @Param("measurementId") measurementId: string, @UploadedFile() file?: Express.Multer.File) {
    return this.wounds.addPhoto(requireTenantId(u), u, id, measurementId, file);
  }

  @Get("wounds/:id/photo")
  async woundPhoto(@CurrentUser() u: JwtUser, @Param("id") id: string, @Query("key") key: string, @Res({ passthrough: true }) res: Response) {
    const p = await this.wounds.photo(requireTenantId(u), id, key);
    res.setHeader("Content-Type", p.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    return new StreamableFile(p.stream);
  }

  @Post("wounds/:id/close")
  @HttpCode(200)
  closeWound(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: CloseWoundBodyDto) {
    return this.wounds.close(requireTenantId(u), u, id, b.outcome);
  }
}
