import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req, Res } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createHash } from "node:crypto";
import { clientIpOf } from "../common/http-hardening";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { requireFeature } from "../feature-flags/require-feature";
import { SubmitRegistrationDto } from "./dto/registration.dto";
import { REGISTRATION_CONSENT_NOTICE_VERSION } from "./identity-config";
import { IdentityRateLimiter } from "./identity-rate-limiter.service";
import { REGISTRATION_LINK_UNAVAILABLE, RegistrationLinksService } from "./registration-links.service";
import { RegistrationInvitesService } from "./registration-invites.service";
import { RegistrationSubmissionsService } from "./registration-submissions.service";
import { OnboardingEventsService } from "./onboarding-events.service";

type Req_ = { headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string }; ip?: string };
type Res_ = { setHeader: (k: string, v: string) => void };

/**
 * Public self-registration (no login). The token is a bearer secret: it is never logged, answers are no-store, and every refusal of a token
 * (unknown, tampered, expired, revoked, replayed, wrong branch) is the same 404 so a caller cannot tell why. The page learns nothing about patients:
 * the submit answer is identical whether or not the person is already registered, because submit never looks at patients.
 */
@ApiTags("public")
@Controller("public/registration")
export class PublicRegistrationController {
  constructor(
    private readonly links: RegistrationLinksService,
    private readonly submissions: RegistrationSubmissionsService,
    private readonly limiter: IdentityRateLimiter,
    private readonly flags: FeatureFlagsService,
    private readonly invites: RegistrationInvitesService,
    private readonly onboarding: OnboardingEventsService,
  ) {}

  private async throttle(req: Req_, kind: string, token: string, perIp: number, perToken: number) {
    const tk = createHash("sha256").update(token).digest("hex").slice(0, 16);
    await this.limiter.enforce(`pid-reg:${kind}:ip:${clientIpOf(req)}`, perIp, 60_000);
    await this.limiter.enforce(`pid-reg:${kind}:t:${tk}`, perToken, 60_000);
  }

  private unavailable(): never {
    throw new NotFoundException({ code: REGISTRATION_LINK_UNAVAILABLE, message: "This link is not available" });
  }

  @Get(":token")
  @ApiOperation({ summary: "Public: branch display name, locales and consent notice version for a valid registration link; the same 404 for any invalid one" })
  @ApiOkResponse()
  async info(@Param("token") token: string, @Req() req: Req_, @Res({ passthrough: true }) res: Res_) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    await this.throttle(req, "info", token, 60, 30);
    const link = await this.links.resolve(token);
    if (!link) this.unavailable();
    await requireFeature(this.flags, link.tenantId, "patients.self_registration");
    const clinic = await this.links.publicInfo(link);
    if (!clinic) this.unavailable();
    // Funnel: an invite moves to OPENED once; any other link counts one QR page load as STARTED (reloads count, which can only understate completion).
    const isInvite = link.kind === "SESSION" ? await this.invites.markOpened(link.id) : false;
    if (!isInvite) await this.onboarding.record({ tenantId: link.tenantId, clinicId: link.clinicId, channel: "QR", stage: "STARTED", origin: "STANDALONE", refId: link.id });
    return {
      clinicNameEn: clinic.tenant.name || clinic.nameEn,
      clinicNameAr: clinic.tenant.nameAr || clinic.nameAr,
      branchNameEn: clinic.nameEn,
      branchNameAr: clinic.nameAr,
      locales: ["ar", "en"],
      defaultLocale: "ar",
      consentNoticeVersion: REGISTRATION_CONSENT_NOTICE_VERSION,
      kind: link.kind,
    };
  }

  @Post(":token")
  @HttpCode(201)
  @ApiOperation({ summary: "Public: submit the self-registration form. Creates a request for reception to review (no patient is created). Idempotent on idempotencyKey." })
  @ApiOkResponse()
  async submit(@Param("token") token: string, @Body() body: SubmitRegistrationDto, @Req() req: Req_, @Res({ passthrough: true }) res: Res_) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    await this.throttle(req, "submit", token, 12, 20);
    // A used SESSION link still resolves here so a retry with the SAME idempotency key gets its first answer; any other key is refused in submit().
    const link = await this.links.resolve(token, { allowUsedSession: true });
    if (!link) this.unavailable();
    return this.submissions.submit(link, body);
  }
}
