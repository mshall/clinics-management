import { Body, Controller, Get, Header, NotFoundException, Param, Post, Req, StreamableFile, UseGuards } from "@nestjs/common";
import { clientIpOf } from "../common/http-hardening";
import { logRxAccess, RxVerifyRateLimitGuard, RxVerifyThrottle } from "./rx-verify-throttle";
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { RX_CANCEL_REASON_CODES } from "./rx-lifecycle-events";
import { ApiBearerAuth, ApiProperty, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { ENCOUNTERS_MUTATE_ROLES, ENCOUNTERS_VIEW_ROLES } from "../user-nav-tabs/nav-tab-module-roles";
import { RxShareService } from "./rx-share.service";
import { RequiresScope, ScopeGuard } from "../scope-of-practice/scope-of-practice-public";

export class CancelRxDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: "Why the prescription is cancelled (audited)" })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ required: false, enum: RX_CANCEL_REASON_CODES, description: "Closed reason code sent to the pharmacy and the patient vault (the free-text reason never leaves the Clinic). Default OTHER." })
  @IsOptional()
  @IsIn([...RX_CANCEL_REASON_CODES])
  reasonCode?: string;
}

@ApiTags("encounters")
@ApiBearerAuth("bearer")
@Controller("encounters")
@UseGuards(JwtAuthGuard, FeatureGuard, ScopeGuard)
export class RxShareController {
  constructor(
    private readonly rx: RxShareService,
    private readonly navTabAccess: NavTabAccessService,
  ) {}

  @RequiresScope("rx.prescribe")
  @Post(":id/prescription/print")
  @ApiOperation({ summary: "CL-03: printable signed Rx (brand + ingredient + Arabic sig) with a fresh verification QR link" })
  @ApiOkResponse()
  async print(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    await this.navTabAccess.assertViewTab(user, "encounters", ENCOUNTERS_VIEW_ROLES, "You do not have permission to view encounters");
    return this.rx.printable(requireTenantId(user), id, user);
  }

  @RequiresScope("rx.prescribe")
  @Post(":id/prescription/send")
  @ApiOperation({ summary: "CL-03: send the signed Rx PDF to the patient on WhatsApp (approved template, consent-checked)" })
  @ApiOkResponse()
  async send(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    await this.navTabAccess.assertMutateTab(
      user,
      "encounters",
      ENCOUNTERS_MUTATE_ROLES,
      "You do not have permission to change encounters",
    );
    return this.rx.sendToPatient(requireTenantId(user), id, user);
  }

  @Get(":id/prescription/state")
  @ApiOperation({ summary: "ERX P2-6 UI: versions of the issued prescription (issued, superseded, cancelled), whether it left the Clinic, and whether a re-sign is pending" })
  @ApiOkResponse()
  async state(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    await this.navTabAccess.assertViewTab(user, "encounters", ENCOUNTERS_VIEW_ROLES, "You do not have permission to view encounters");
    return this.rx.state(requireTenantId(user), id, user);
  }

  @RequiresScope("rx.prescribe")
  @Post(":id/prescription/cancel")
  @ApiOperation({ summary: "ERX P0-1: the doctor cancels an issued prescription with a reason; its QR/PDF links stop verifying" })
  @ApiOkResponse()
  async cancel(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: CancelRxDto) {
    await this.navTabAccess.assertMutateTab(
      user,
      "encounters",
      ENCOUNTERS_MUTATE_ROLES,
      "You do not have permission to change encounters",
    );
    return this.rx.cancel(requireTenantId(user), id, user, body.reason, body.reasonCode);
  }

  @RequiresScope("rx.prescribe")
  @RequiresFeature("clinic.eprescription_handoff")
  @Post(":id/prescription/handoff")
  @ApiOperation({
    summary: "KCV203: hand the signed e-prescription to Kiorly Pharmacy via Kiorly marketplace (PrescriptionIssued; patient consent token required)",
  })
  @ApiOkResponse()
  async handoff(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    await this.navTabAccess.assertMutateTab(
      user,
      "encounters",
      ENCOUNTERS_MUTATE_ROLES,
      "You do not have permission to change encounters",
    );
    return this.rx.handoffToPharmacy(requireTenantId(user), id, user);
  }
}

@ApiTags("public")
@Controller("public/rx/verify")
@UseGuards(RxVerifyRateLimitGuard)
export class PublicRxVerifyController {
  constructor(
    private readonly rx: RxShareService,
    private readonly throttle: RxVerifyThrottle,
  ) {}

  private async run<T>(route: "verify" | "pdf", token: string, req: object, fn: () => Promise<T>, outcome: (r: T) => string): Promise<T> {
    const ip = clientIpOf(req);
    try {
      const r = await fn();
      logRxAccess(route, outcome(r), token, ip);
      return r;
    } catch (e) {
      if (e instanceof NotFoundException) {
        await this.throttle.recordMiss(ip);
        logRxAccess(route, "NOT_FOUND", token, ip);
      }
      throw e;
    }
  }

  @Get(":token")
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex")
  @Header("Referrer-Policy", "no-referrer")
  @ApiOperation({ summary: "CL-03: pharmacy verification of the issued prescription snapshot (no auth; throttled; uniform 404; no more PHI than the printed Rx)" })
  @ApiOkResponse()
  verify(@Param("token") token: string, @Req() req: object) {
    return this.run("verify", token, req, () => this.rx.verify(token), (r) => r.status);
  }

  @Get(":token/pdf")
  @Header("Cache-Control", "no-store")
  @Header("X-Robots-Tag", "noindex")
  @ApiOperation({ summary: "CL-03: signed prescription PDF behind the WhatsApp document link" })
  @ApiProduces("application/pdf")
  async pdf(@Param("token") token: string, @Req() req: object) {
    const { pdf, filename } = await this.run("pdf", token, req, () => this.rx.pdf(token), () => "PDF");
    return new StreamableFile(pdf, {
      type: "application/pdf",
      disposition: `inline; filename="${filename}"`,
    });
  }
}
