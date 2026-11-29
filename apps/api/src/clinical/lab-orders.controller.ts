import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { EntitlementGuard } from "../entitlements/entitlement.guard";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { RequiresScope, ScopeGuard } from "../scope-of-practice/scope-of-practice-public";
import { clientIpOf } from "../common/http-hardening";
import { LabOrdersService } from "./lab-orders.service";
import { LabResultsService } from "./lab-results.service";
import { AckCriticalDto, AmendLabOrderDto, CancelLabOrderDto, CreateLabOrderDto, DuplicateCheckDto, IssueLabOrderDto, LabMappingDto, LinkFollowUpDto, UpdateLabOrderDto } from "./lab-orders.dto";
import { logRxAccess, RxVerifyRateLimitGuard, RxVerifyThrottle } from "./rx-verify-throttle";

/** L-P1-1 — electronic laboratory orders (Clinic). Static segments are declared before `:id`. */
@ApiTags("lab-orders")
@ApiBearerAuth("bearer")
@Controller("clinical/lab-orders")
@UseGuards(JwtAuthGuard, EntitlementGuard, FeatureGuard, ScopeGuard)
@RequiresEntitlement("mod_clinical")
export class LabOrdersController {
  constructor(
    private readonly orders: LabOrdersService,
    private readonly results: LabResultsService,
  ) {}

  @Get("catalogue")
  @ApiOperation({ summary: "Search the Clinic's service catalogue with its LOINC / lab-code mapping (mapped first)" })
  catalogue(@CurrentUser() user: JwtUser, @Query("q") q = "") {
    return this.orders.searchCatalogue(requireTenantId(user), q);
  }

  @Put("catalogue/:catalogItemId/mapping")
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Set the LOINC number / lab test code of a catalogue item (provenance MANUAL, audited)" })
  mapping(@CurrentUser() user: JwtUser, @Param("catalogItemId") id: string, @Body() body: LabMappingDto) {
    return this.orders.upsertMapping(requireTenantId(user), user.userId, id, body);
  }

  @Get("eligible-labs")
  @ApiOperation({ summary: "Laboratories the doctor may choose (verified by Kiorex). Empty = leave the choice to the patient" })
  eligibleLabs() {
    return this.orders.eligibleLabs();
  }

  @Post("duplicate-check")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Open orders of the same patient that already cover any of these tests" })
  duplicateCheck(@CurrentUser() user: JwtUser, @Body() body: DuplicateCheckDto) {
    return this.orders.duplicateCheck(requireTenantId(user), body.patientId, body.tests, body.excludeOrderId);
  }

  @Get("critical")
  @ApiOperation({ summary: "Critical lab alerts that passed the acknowledgement deadline (ids and level only, never values)" })
  critical(@CurrentUser() user: JwtUser, @Query("status") status?: "OPEN" | "ACKNOWLEDGED") {
    return this.results.listCritical(requireTenantId(user), user, status === "OPEN" || status === "ACKNOWLEDGED" ? status : undefined);
  }

  @Post("critical/:id/acknowledge")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "The doctor acknowledges a critical result (audited, idempotent)" })
  ackCritical(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: AckCriticalDto) {
    return this.results.acknowledgeCritical(requireTenantId(user), user, id, body.note);
  }

  @Get("patients/:patientId/results")
  @ApiOperation({ summary: "Received lab reports of a patient (withdrawn ones are kept and marked)" })
  patientResults(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string) {
    return this.results.patientResults(requireTenantId(user), patientId);
  }

  @Get("patients/:patientId/analytes")
  @ApiOperation({ summary: "Analytes with numeric history" })
  analytes(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string) {
    return this.results.analytes(requireTenantId(user), patientId);
  }

  @Get("patients/:patientId/trend")
  @ApiOperation({ summary: "Trend of one analyte; only values with the same unit and method share a series" })
  trend(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string, @Query("analyteKey") analyteKey: string) {
    return this.results.trend(requireTenantId(user), patientId, analyteKey ?? "");
  }

  @Post("results/:importId/follow-up")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Link a follow-up appointment (booked through the appointment API) to a received report" })
  followUp(@CurrentUser() user: JwtUser, @Param("importId") importId: string, @Body() body: LinkFollowUpDto) {
    return this.results.linkFollowUp(requireTenantId(user), user, importId, body.appointmentId);
  }

  @Get()
  @ApiOperation({ summary: "Lab orders (with lab-side status and result counts)" })
  list(@CurrentUser() user: JwtUser, @Query("patientId") patientId?: string, @Query("encounterId") encounterId?: string, @Query("status") status?: string) {
    return this.orders.listOrders(requireTenantId(user), { patientId, encounterId, status });
  }

  @Post()
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Create a DRAFT electronic lab order (tests from the catalogue; free text is allowed and flagged unmapped)" })
  create(@CurrentUser() user: JwtUser, @Body() body: CreateLabOrderDto) {
    return this.orders.createDraft(requireTenantId(user), user, body);
  }

  @Get(":id")
  @ApiOperation({ summary: "Order with its snapshot versions, received results and critical alerts" })
  one(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.orders.getOrder(requireTenantId(user), id);
  }

  @Patch(":id")
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Edit a draft (not yet issued)" })
  update(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: UpdateLabOrderDto) {
    return this.orders.updateDraft(requireTenantId(user), id, body);
  }

  @Post(":id/issue")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @RequiresFeature("clinic.lab_order_handoff")
  @ApiOperation({ summary: "Issue the order: verified prescriber, consent, policy and duplicate checks, immutable snapshot, LabOrderIssued on the outbox. Idempotent" })
  issue(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: IssueLabOrderDto) {
    return this.orders.issue(requireTenantId(user), user, id, { acknowledgeDuplicates: body?.acknowledgeDuplicates });
  }

  @Post(":id/amend")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @RequiresFeature("clinic.lab_order_handoff")
  @ApiOperation({ summary: "Amend an issued order: version N+1, version N superseded, its token revoked, LabOrderSuperseded + LabOrderIssued" })
  amend(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: AmendLabOrderDto) {
    return this.orders.amend(requireTenantId(user), user, id, body);
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Cancel an issued order: token revoked for real, LabOrderCancelled emitted. Idempotent" })
  cancel(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: CancelLabOrderDto) {
    return this.orders.cancel(requireTenantId(user), user, id, body);
  }

  @Post(":id/repeat")
  @RequiresScope("orders.lab_radiology")
  @ApiOperation({ summary: "Repeat order: a new draft with the same tests (must be issued and pass every check)" })
  repeat(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.orders.repeat(requireTenantId(user), user, id);
  }
}

@ApiTags("public")
@Controller("public/lab-orders/verify")
@UseGuards(RxVerifyRateLimitGuard)
export class PublicLabOrderVerifyController {
  constructor(
    private readonly orders: LabOrdersService,
    private readonly throttle: RxVerifyThrottle,
  ) {}

  @Get(":token")
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "Public verification of an issued lab order version (no auth; throttled; uniform 404; no more PHI than initials and test names)" })
  async verify(@Param("token") token: string, @Req() req: object) {
    const ip = clientIpOf(req);
    try {
      const r = await this.orders.verifyPublic(token);
      logRxAccess("verify", `LAB_${r.status}`, token, ip);
      return r;
    } catch (e) {
      if (e instanceof NotFoundException) {
        await this.throttle.recordMiss(ip);
        logRxAccess("verify", "LAB_NOT_FOUND", token, ip);
      }
      throw e;
    }
  }
}
