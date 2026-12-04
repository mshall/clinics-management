import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { DataRequestBodyDto, DataRequestMoveBodyDto, SurveyLinkBodyDto, TicketMoveBodyDto } from "./nurse-wc.controller.dto";
import { assertAgencyManager } from "./wc-nurse-scope";
import { WcSharedRowsService } from "./wc-shared-rows.service";

/**
 * FC-WC (founder, 4 Dec 2026, contracts 1.62.0): the shared rows opened to every clinic, on the same service as the Nurse and Physio side.
 * S08 quality (answers arrive from the Kiorex survey page; low scores open complaints), S12 credential expiry alerts, S19 patient data requests.
 * New routes only: no existing Clinic screen or route changes.
 */
@ApiTags("clinic-quality")
@ApiBearerAuth("bearer")
@Controller("clinic/wc")
@UseGuards(JwtAuthGuard)
export class ClinicWcController {
  constructor(private readonly shared: WcSharedRowsService) {}

  @Get("feedback/summary")
  @ApiOperation({ summary: "S08: quality dashboard (NPS, satisfaction, open complaints) for the last 90 days" })
  feedbackSummary(@CurrentUser() u: JwtUser) {
    assertAgencyManager(u, "see patient feedback");
    return this.shared.feedbackSummary(requireTenantId(u));
  }

  @Post("feedback/:id/ticket")
  @HttpCode(200)
  ticketMove(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: TicketMoveBodyDto) {
    return this.shared.ticketMove(requireTenantId(u), u, id, b.to, b.note);
  }

  @Post("visits/:appointmentId/survey-link")
  @HttpCode(200)
  @ApiOperation({ summary: "S08: signed link to the shared Kiorex survey page for a finished visit (sent by the Kiorex hub; nothing is sent here)" })
  surveyLink(@CurrentUser() u: JwtUser, @Param("appointmentId") id: string, @Body() b: SurveyLinkBodyDto) {
    assertAgencyManager(u, "create survey links");
    return this.shared.surveyLink(requireTenantId(u), id, { locale: b?.locale });
  }

  @Get("credentials/alerts")
  credentialAlerts(@CurrentUser() u: JwtUser) {
    return this.shared.credentialAlerts(requireTenantId(u), u);
  }

  @Post("data-requests")
  dataRequest(@CurrentUser() u: JwtUser, @Body() b: DataRequestBodyDto) {
    assertAgencyManager(u, "log patient data requests");
    return this.shared.dataRequestReceive(requireTenantId(u), u, b);
  }

  @Post("data-requests/:id/move")
  @HttpCode(200)
  dataRequestMove(@CurrentUser() u: JwtUser, @Param("id") id: string, @Body() b: DataRequestMoveBodyDto) {
    assertAgencyManager(u, "handle patient data requests");
    return this.shared.dataRequestMove(requireTenantId(u), u, id, b);
  }

  @Get("data-requests")
  dataRequests(@CurrentUser() u: JwtUser) {
    assertAgencyManager(u, "see patient data requests");
    return this.shared.dataRequests(requireTenantId(u));
  }
}
