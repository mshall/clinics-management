import { Body, Controller, NotFoundException, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { EntitlementGuard } from "../entitlements/entitlement.guard.contract";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator.contract";
import { InsuranceEligibilityDto, InsuranceSubmitClaimDto } from "./insurance-provider.dto";
import { InsuranceProviderService } from "./insurance-provider.service";
import { providerFamilyEnabled } from "./provider-host.service";

/** E34 insurance provider port (eligibility, claim submission). 404 unless PROVIDER_INSURANCE_ENABLED=true; results carry their provenance (SIMULATED until a real insurer is configured). */
@ApiTags("insurance-provider")
@ApiBearerAuth("bearer")
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresEntitlement("mod_invoices")
@Controller("insurance-provider")
export class InsuranceProviderController {
  constructor(private readonly svc: InsuranceProviderService) {}
  private gate() { if (!providerFamilyEnabled("insurance")) throw new NotFoundException(); }

  @Post("eligibility")
  @ApiOperation({ summary: "E34: member eligibility through the insurance port (advisory, audited)" })
  eligibility(@CurrentUser() user: JwtUser, @Body() body: InsuranceEligibilityDto) { this.gate(); return this.svc.eligibility(user, body); }

  @Post("claims/submit")
  @ApiOperation({ summary: "E34: submit a claim through the insurance port (idempotent on claimRef; does not touch MN-05 claim batches)" })
  submit(@CurrentUser() user: JwtUser, @Body() body: InsuranceSubmitClaimDto) { this.gate(); return this.svc.submitClaim(user, body); }
}
