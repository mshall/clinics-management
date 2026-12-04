import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { memoryStorage } from "multer";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { MEDIA_ROUTE_LIMIT } from "../clinical/clinical-media.contract";
import { recordInstrumentLicence } from "../clinical/instruments/instrument-licences.contract";
import { PrismaService } from "../prisma/prisma.service";
import { AssessmentsService } from "./assessments.service";
import { IncidentsService } from "./incidents.service";
import { EquipmentBodyDto, EquipmentEventBodyDto, StockConsumeBodyDto, StockItemBodyDto, StockReceiveBodyDto, DataRequestBodyDto, DataRequestMoveBodyDto, InstalmentPaymentBodyDto, InstalmentPlanBodyDto, TicketMoveBodyDto, VisitFeedbackBodyDto, AmendVisitRecordBodyDto, AssessmentEscalationBodyDto, ChecklistRunBodyDto, ChecklistTemplateBodyDto, ShiftOfferBodyDto, VerificationCodeBodyDto, VisitPhotoBodyDto, VerificationEndBodyDto, VerificationPointBodyDto, VerificationSignatureQueryDto, CloseCareTaskBodyDto, CloseWoundBodyDto, CreateWoundBodyDto, MeasureWoundBodyDto, RecordAssessmentBodyDto, RecordInstrumentLicenceBodyDto, ReportIncidentBodyDto, UpdateIncidentReviewBodyDto } from "./nurse-wc.controller.dto";
import { VisitRecordAmendmentsService } from "./visit-record-amendments.service";
import { WoundsService } from "./wounds.service";
import { NurseWcShouldService } from "./nurse-wc-should.service";
import { WcSharedRowsService } from "./wc-shared-rows.service";
import { WcOpsRowsService } from "./wc-ops-rows.service";
import type { Answers } from "../clinical/instruments/instruments.contract";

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
    private readonly should: NurseWcShouldService,
    private readonly shared: WcSharedRowsService,
    private readonly ops: WcOpsRowsService,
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

  // ---- N03 visit verification (nurse.visit_verification) ----
  @Post("visits/:appointmentId/verification/start")
  @HttpCode(200)
  verificationStart(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Body() b: VerificationPointBodyDto) {
    return this.should.verificationStart(requireTenantId(u), u, id, b);
  }

  @Post("visits/:appointmentId/verification/end")
  @HttpCode(200)
  @ApiOperation({ summary: "N03: end the visit; a one-time code goes to the patient's (or consented family member's) phone, or a signature is captured" })
  verificationEnd(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Body() b: VerificationEndBodyDto) {
    return this.should.verificationEnd(requireTenantId(u), u, id, b);
  }

  @Post("visits/:appointmentId/verification/code")
  @HttpCode(200)
  verificationCode(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Body() b: VerificationCodeBodyDto) {
    return this.should.verificationConfirmCode(requireTenantId(u), u, id, b.code);
  }

  @Post("visits/:appointmentId/verification/signature")
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MEDIA_ROUTE_LIMIT.CLINICAL_PHOTO } }))
  verificationSignature(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Query() q: VerificationSignatureQueryDto, @UploadedFile() file?: Express.Multer.File) {
    return this.should.verificationSignature(requireTenantId(u), u, id, q, file);
  }

  @Get("visits/:appointmentId/verification")
  verification(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string) {
    return this.should.verificationGet(requireTenantId(u), u, id);
  }

  // ---- N07 shift offers (nurse.shift_offers) ----
  @Post("shift-offers")
  offerShift(@CurrentUser() u: JwtUser, @Body() b: ShiftOfferBodyDto) {
    return this.should.offerCreate(requireTenantId(u), u, b);
  }

  @Get("shift-offers")
  shiftOffers(@CurrentUser() u: JwtUser) {
    return this.should.offersList(requireTenantId(u), u);
  }

  @Get("shift-offers/mine")
  myShiftOffers(@CurrentUser() u: JwtUser) {
    return this.should.offersForMe(requireTenantId(u), u);
  }

  @Post("shift-offers/:id/accept")
  @HttpCode(200)
  @ApiOperation({ summary: "N07: take an open shift (first verified nurse in zone wins; 409 OFFER_TAKEN otherwise)" })
  acceptShift(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.should.offerAccept(requireTenantId(u), u, id);
  }

  @Post("shift-offers/:id/cancel")
  @HttpCode(200)
  cancelShift(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.should.offerCancel(requireTenantId(u), u, id);
  }

  // ---- N08 procedure checklists (nurse.procedure_checklists) ----
  @Get("checklists/drafts")
  checklistDrafts() {
    return this.should.checklistDrafts();
  }

  @Get("checklists/templates")
  checklistTemplates(@CurrentUser() u: JwtUser, @Query("status") status?: string) {
    return this.should.templates(requireTenantId(u), status);
  }

  @Post("checklists/templates")
  createChecklist(@CurrentUser() u: JwtUser, @Body() b: ChecklistTemplateBodyDto) {
    return this.should.templateSave(requireTenantId(u), u, null, b);
  }

  @Post("checklists/templates/:id")
  updateChecklist(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: ChecklistTemplateBodyDto) {
    return this.should.templateSave(requireTenantId(u), u, id, b);
  }

  @Post("checklists/templates/:id/publish")
  @HttpCode(200)
  publishChecklist(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.should.templatePublish(requireTenantId(u), u, id);
  }

  @Post("checklists/runs")
  runChecklist(@CurrentUser() u: JwtUser, @Body() b: ChecklistRunBodyDto) {
    return this.should.runChecklist(requireTenantId(u), u, b);
  }

  @Get("patients/:patientId/checklists")
  checklistHistory(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string) {
    return this.should.checklistHistory(requireTenantId(u), patientId);
  }

  // ---- N10 doctor-order photo (nurse.mar) and agency timesheet ----
  @Post("mar/orders/:id/photo")
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MEDIA_ROUTE_LIMIT.DOCUMENT } }))
  orderPhoto(@CurrentUser() u: JwtUser, @Param("id") id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.should.orderPhoto(requireTenantId(u), u, id, file);
  }

  @Get("mar/orders/:id/photo")
  async orderPhotoRead(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return new StreamableFile(await this.should.orderPhotoRead(requireTenantId(u), id));
  }

  @Get("agency/timesheet")
  @ApiOperation({ summary: "N10: monthly timesheet CSV (shifts with worked hours, finished visits per nurse; no patient data)" })
  async timesheet(@CurrentUser() u: JwtUser, @Query("month") month: string, @Res({ passthrough: true }) res: Response) {
    const csv = await this.should.timesheet(requireTenantId(u), u, month);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="timesheet-${month}.csv"`);
    return csv;
  }

  // ---- staff app field photos (NURSE edition or pack_physio; consent required) ----
  @Post("visits/:appointmentId/photos")
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", properties: { file: { type: "string", format: "binary" }, kind: { type: "string", enum: ["WOUND", "OTHER"] }, consent: { type: "boolean" } } } })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MEDIA_ROUTE_LIMIT.CLINICAL_PHOTO } }))
  addVisitPhoto(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Body() b: VisitPhotoBodyDto, @Headers("idempotency-key") idem?: string, @UploadedFile() file?: Express.Multer.File) {
    return this.should.visitPhotoAdd(requireTenantId(u), u, id, { kind: b?.kind, consent: b?.consent, clientRef: idem?.trim().slice(0, 100) || undefined }, file);
  }

  @Get("visits/:appointmentId/photos")
  visitPhotos(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string) {
    return this.should.visitPhotos(requireTenantId(u), u, id);
  }

  @Get("visits/:appointmentId/photos/:photoId")
  async visitPhoto(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Param("photoId") photoId: string, @Res({ passthrough: true }) res: Response) {
    const p = await this.should.visitPhotoRead(requireTenantId(u), u, id, photoId);
    res.setHeader("Content-Type", p.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    return new StreamableFile(p.stream);
  }

  // ---- S25 route planning (nurse.route_planning; read-only suggestion) ----
  @Get("route-plan")
  @ApiOperation({ summary: "S25: suggested order of the day's home visits per nurse (engines route planner, estimated travel; nothing is changed)" })
  routePlan(@CurrentUser() u: JwtUser, @Query("date") date: string) {
    return this.should.routePlan(requireTenantId(u), u, date);
  }

  // ---- shared rows, Nurse and Physio side (S05, S07, S08, S12, S19) ----
  @Post("instalments")
  instalmentsCreate(@CurrentUser() u: JwtUser, @Body() b: InstalmentPlanBodyDto) {
    return this.shared.instalmentsCreate(requireTenantId(u), u, b);
  }

  @Post("instalments/:id/payments")
  @HttpCode(200)
  instalmentPay(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: InstalmentPaymentBodyDto) {
    return this.shared.instalmentPay(requireTenantId(u), u, id, b);
  }

  @Get("instalments/due")
  instalmentsDue(@CurrentUser() u: JwtUser) {
    return this.shared.instalmentsDue(requireTenantId(u));
  }

  @Get("followups/due")
  followupsDue(@CurrentUser() u: JwtUser) {
    return this.shared.followupsDue(requireTenantId(u));
  }

  @Post("visits/:appointmentId/feedback")
  feedback(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Body() b: VisitFeedbackBodyDto) {
    return this.shared.feedbackSubmit(requireTenantId(u), u, id, b);
  }

  @Get("feedback/summary")
  feedbackSummary(@CurrentUser() u: JwtUser) {
    return this.shared.feedbackSummary(requireTenantId(u));
  }

  @Post("feedback/:id/ticket")
  @HttpCode(200)
  ticketMove(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: TicketMoveBodyDto) {
    return this.shared.ticketMove(requireTenantId(u), u, id, b.to, b.note);
  }

  @Get("credentials/alerts")
  credentialAlerts(@CurrentUser() u: JwtUser) {
    return this.shared.credentialAlerts(requireTenantId(u), u);
  }

  @Post("data-requests")
  dataRequest(@CurrentUser() u: JwtUser, @Body() b: DataRequestBodyDto) {
    return this.shared.dataRequestReceive(requireTenantId(u), u, b);
  }

  @Post("data-requests/:id/move")
  @HttpCode(200)
  dataRequestMove(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: DataRequestMoveBodyDto) {
    return this.shared.dataRequestMove(requireTenantId(u), u, id, b);
  }

  @Get("data-requests")
  dataRequests(@CurrentUser() u: JwtUser) {
    return this.shared.dataRequests(requireTenantId(u));
  }

  // ---- shared rows, Nurse and Physio side (S09, S10, S11, S23) ----
  @Get("analytics")
  analytics(@CurrentUser() u: JwtUser, @Query("from") from: string, @Query("to") to: string) {
    return this.ops.analytics(requireTenantId(u), u, { from, to });
  }

  @Post("inventory/items")
  stockItem(@CurrentUser() u: JwtUser, @Body() b: StockItemBodyDto) {
    return this.ops.inventoryDefine(requireTenantId(u), u, b);
  }

  @Post("inventory/receive")
  stockReceive(@CurrentUser() u: JwtUser, @Body() b: StockReceiveBodyDto) {
    return this.ops.inventoryReceive(requireTenantId(u), u, b);
  }

  @Post("inventory/consume")
  @HttpCode(200)
  stockConsume(@CurrentUser() u: JwtUser, @Body() b: StockConsumeBodyDto) {
    return this.ops.inventoryConsume(requireTenantId(u), u, b);
  }

  @Get("inventory")
  stockStatus(@CurrentUser() u: JwtUser) {
    return this.ops.inventoryStatus(requireTenantId(u));
  }

  @Post("equipment")
  equipment(@CurrentUser() u: JwtUser, @Body() b: EquipmentBodyDto) {
    return this.ops.equipmentAdd(requireTenantId(u), u, b);
  }

  @Post("equipment/:id/events")
  @HttpCode(200)
  equipmentEvent(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: EquipmentEventBodyDto) {
    return this.ops.equipmentEvent(requireTenantId(u), u, id, b);
  }

  @Get("equipment")
  equipmentList(@CurrentUser() u: JwtUser) {
    return this.ops.equipmentList(requireTenantId(u));
  }

  @Get("appointments/:appointmentId/checkin-link")
  checkinLink(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string) {
    return this.ops.checkinLink(requireTenantId(u), id);
  }
}

/** S23 — the patient's QR check-in on arrival (no sign-in; a signed appointment-bound token; no patient data returned). */
@ApiTags("public")
@Controller("public/checkin")
export class PublicCheckinController {
  constructor(private readonly ops: WcOpsRowsService) {}

  @Post(":token")
  @HttpCode(200)
  checkin(@Param("token") token: string) {
    return this.ops.selfCheckin(token);
  }
}

