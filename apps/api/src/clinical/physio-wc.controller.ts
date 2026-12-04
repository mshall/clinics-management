import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { memoryStorage } from "multer";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { MEDIA_ROUTE_LIMIT } from "./clinical-media";
import type { Answers } from "./instruments/instruments";
import { ExerciseLibraryItemBodyDto, GroupAttendanceBodyDto, GroupSeatBodyDto, GroupSessionBodyDto, HepDoneBodyDto, PhysioAuthorisationBodyDto, PhysioBodyChartBodyDto, PhysioOutcomeInviteBodyDto, PhysioOutcomeScoreBodyDto, PhysioPublicOutcomeSubmitBodyDto, ProgrammeFromLibraryBodyDto } from "./physio-wc.controller.dto";
import { PhysioWcService } from "./physio-wc.service";

/** Wave 2 world-class Physiotherapy rows (T01-T07). Every route is for organisations that enabled pack_physio (checked in the service). */
@ApiTags("clinical")
@ApiBearerAuth("bearer")
@Controller("clinical/physio/wc")
@UseGuards(JwtAuthGuard)
export class PhysioWcController {
  constructor(private readonly wc: PhysioWcService) {}

  @Get("workspace")
  @ApiOperation({ summary: "T01: what the physiotherapy workspace may show for this organisation" })
  workspace(@CurrentUser() u: JwtUser) {
    return this.wc.workspace(requireTenantId(u));
  }

  @Get("patients/:patientId/episodes")
  episodes(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string) {
    return this.wc.episodes(requireTenantId(u), patientId);
  }

  @Get("plans/:planId")
  episode(@CurrentUser() u: JwtUser, @Param("planId") planId: string) {
    return this.wc.episode(requireTenantId(u), planId);
  }

  @Put("assessments/:id/body-chart")
  @ApiOperation({ summary: "T04: save the body chart (pain map) with the assessment" })
  bodyChart(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: PhysioBodyChartBodyDto) {
    return this.wc.setBodyChart(requireTenantId(u), u, id, b.marks);
  }

  // T02
  @Get("outcomes/instruments")
  instruments(@CurrentUser() u: JwtUser) {
    return this.wc.instruments(requireTenantId(u));
  }

  @Post("outcomes")
  recordScore(@CurrentUser() u: JwtUser, @Body() b: PhysioOutcomeScoreBodyDto) {
    return this.wc.recordScore(requireTenantId(u), u, { ...b, answers: b.answers as Answers });
  }

  @Post("outcomes/invites")
  @ApiOperation({ summary: "T02: one-use self-completion link for the patient's phone (7 days)" })
  invite(@CurrentUser() u: JwtUser, @Body() b: PhysioOutcomeInviteBodyDto) {
    return this.wc.createInvite(requireTenantId(u), u, b);
  }

  @Get("patients/:patientId/outcomes")
  outcomes(@CurrentUser() u: JwtUser, @Param("patientId") patientId: string) {
    return this.wc.outcomes(requireTenantId(u), patientId);
  }

  // T03
  @Get("exercises")
  library(@CurrentUser() u: JwtUser, @Query("region") region?: string, @Query("all") all?: string) {
    return this.wc.library(requireTenantId(u), { region, includeInactive: all === "1" });
  }

  @Post("exercises")
  createExercise(@CurrentUser() u: JwtUser, @Body() b: ExerciseLibraryItemBodyDto) {
    return this.wc.saveLibraryItem(requireTenantId(u), u, null, b);
  }

  @Put("exercises/:id")
  updateExercise(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: ExerciseLibraryItemBodyDto) {
    return this.wc.saveLibraryItem(requireTenantId(u), u, id, b);
  }

  @Post("exercises/:id/media")
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: { type: "object", properties: { file: { type: "string", format: "binary" } } } })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MEDIA_ROUTE_LIMIT.CLINICAL_VIDEO } }))
  exerciseMedia(@CurrentUser() u: JwtUser, @Param("id") id: string, @Query("kind") kind: string, @UploadedFile() file?: Express.Multer.File) {
    return this.wc.addLibraryMedia(requireTenantId(u), u, id, kind === "video" ? "CLINICAL_VIDEO" : "CLINICAL_PHOTO", file);
  }

  @Get("media")
  async media(@CurrentUser() u: JwtUser, @Query("key") key: string, @Res({ passthrough: true }) res: Response) {
    const m = await this.wc.media(requireTenantId(u), key);
    res.setHeader("Content-Type", m.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    return new StreamableFile(m.stream);
  }

  @Put("plans/:planId/home-programme")
  @ApiOperation({ summary: "T03: build the home programme from library exercises (adherence history kept per exercise)" })
  programme(@CurrentUser() u: JwtUser, @Param("planId") planId: string, @Body() b: ProgrammeFromLibraryBodyDto) {
    return this.wc.programmeFromLibrary(requireTenantId(u), u, planId, b.items);
  }

  @Get("plans/:planId/adherence")
  adherence(@CurrentUser() u: JwtUser, @Param("planId") planId: string) {
    return this.wc.adherence(requireTenantId(u), planId);
  }

  // T05
  @Post("groups")
  createGroup(@CurrentUser() u: JwtUser, @Body() b: GroupSessionBodyDto) {
    return this.wc.createGroup(requireTenantId(u), u, b);
  }

  @Get("groups")
  groups(@CurrentUser() u: JwtUser, @Query("from") from?: string, @Query("to") to?: string) {
    return this.wc.listGroups(requireTenantId(u), { from, to });
  }

  @Post("groups/:id/seats")
  book(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: GroupSeatBodyDto) {
    return this.wc.book(requireTenantId(u), u, id, b.patientId);
  }

  @Post("groups/:id/seats/cancel")
  @HttpCode(200)
  cancel(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: GroupSeatBodyDto) {
    return this.wc.cancelSeat(requireTenantId(u), u, id, b.patientId);
  }

  @Post("groups/:id/attendance")
  @HttpCode(200)
  attendance(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: GroupAttendanceBodyDto) {
    return this.wc.attendance(requireTenantId(u), u, id, b.marks);
  }

  // T07
  @Post("plans/:planId/authorisations")
  addAuth(@CurrentUser() u: JwtUser, @Param("planId") planId: string, @Body() b: PhysioAuthorisationBodyDto) {
    return this.wc.addAuthorisation(requireTenantId(u), u, planId, b);
  }

  @Post("authorisations/:id/revoke")
  @HttpCode(200)
  revokeAuth(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.wc.revokeAuthorisation(requireTenantId(u), u, id);
  }

  // S21
  @Post("referrals/:referralId/referrer-links")
  @ApiOperation({ summary: "S21: a read-only link for the referring doctor (progress and the discharge letter; 60 days, revocable)" })
  referrerLink(@CurrentUser() u: JwtUser, @Param("referralId") referralId: string) {
    return this.wc.referrerLinkCreate(requireTenantId(u), u, referralId);
  }

  @Post("referrer-links/:linkId/revoke")
  @HttpCode(200)
  revokeReferrerLink(@CurrentUser() u: JwtUser, @Param("linkId") linkId: string) {
    return this.wc.referrerLinkRevoke(requireTenantId(u), u, linkId);
  }

  // T06
  @Get("plans/:planId/discharge-letter")
  letter(@CurrentUser() u: JwtUser, @Param("planId") planId: string) {
    return this.wc.dischargeLetter(requireTenantId(u), planId);
  }

  @Get("plans/:planId/discharge-letter.pdf")
  async letterPdf(@CurrentUser() u: JwtUser, @Param("planId") planId: string, @Res({ passthrough: true }) res: Response) {
    const pdf = await this.wc.dischargeLetterPdf(requireTenantId(u), planId);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="discharge-${planId}.pdf"`);
    return new StreamableFile(pdf);
  }
}

/** Patient-facing pages (no sign-in): T02 self-completion, T03 today's exercises and ticks. Hashed tokens; no patient data on any page. */
@ApiTags("public")
@Controller("public/physio")
export class PhysioWcPublicController {
  constructor(private readonly wc: PhysioWcService) {}

  @Get("outcome/:token")
  outcome(@Param("token") token: string) {
    return this.wc.publicInvite(token);
  }

  @Post("outcome/:token")
  submit(@Param("token") token: string, @Body() b: PhysioPublicOutcomeSubmitBodyDto) {
    return this.wc.publicSubmit(token, b.answers as Answers);
  }

  @Get("referrer/:token")
  referrer(@Param("token") token: string) {
    return this.wc.referrerView(token);
  }

  @Get("hep/:token/today")
  today(@Param("token") token: string) {
    return this.wc.publicToday(token);
  }

  @Post("hep/:token/done")
  done(@Param("token") token: string, @Body() b: HepDoneBodyDto) {
    return this.wc.publicMarkDone(token, b);
  }

  @Get("hep/:token/media")
  async media(@Param("token") token: string, @Query("key") key: string, @Res({ passthrough: true }) res: Response) {
    const m = await this.wc.publicMedia(token, key);
    res.setHeader("Content-Type", m.contentType);
    res.setHeader("Cache-Control", "private, max-age=300");
    return new StreamableFile(m.stream);
  }
}
