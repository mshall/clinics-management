import { Body, Controller, Get, NotFoundException, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../auth/current-user.decorator";
import { EntitlementGuard } from "../../entitlements/entitlement.guard.contract";
import { RequiresEntitlement } from "../../entitlements/requires-entitlement.decorator.contract";
import { JwtAuthGuard } from "../../auth/jwt-auth.guard";
import type { JwtUser } from "../../auth/jwt-user";
import { StartCarePathwayDto } from "./care-pathway.dto";
import { CarePathwayService, carePathwayEnabled, type PathwayInput } from "./care-pathway.service";

/** E21 care pathways. Off (404) unless CARE_PATHWAY_ENABLED=true; tenant comes from the token only. */
@ApiTags("care-pathways")
@ApiBearerAuth("bearer")
@Controller("care-pathways")
@UseGuards(JwtAuthGuard, EntitlementGuard)
@RequiresEntitlement("mod_clinical")
export class CarePathwayController {
  constructor(private readonly svc: CarePathwayService) {}
  private gate() {
    if (!carePathwayEnabled()) throw new NotFoundException();
  }

  @Post("definitions")
  @ApiOperation({ summary: "E21: define a pathway (new version of the code); organisation administrators" })
  define(@CurrentUser() user: JwtUser, @Body() body: PathwayInput) {
    this.gate();
    return this.svc.definePathway(user, body);
  }

  @Get("definitions")
  @ApiOperation({ summary: "E21: pathway definitions of this organisation" })
  definitions(@CurrentUser() user: JwtUser) {
    this.gate();
    return this.svc.listPathways(user);
  }

  @Post("instances")
  @ApiOperation({ summary: "E21: put a patient on the latest version of a pathway" })
  start(@CurrentUser() user: JwtUser, @Body() body: StartCarePathwayDto) {
    this.gate();
    return this.svc.startInstance(user, String(body?.patientId ?? ""), String(body?.code ?? ""));
  }

  @Get("instances/:id")
  @ApiOperation({ summary: "E21: instance with next and overdue steps" })
  get(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    this.gate();
    return this.svc.getInstance(user, id);
  }

  @Post("instances/:id/steps/:stepId/complete")
  @ApiOperation({ summary: "E21: complete one step (refused while a required step is open)" })
  complete(@CurrentUser() user: JwtUser, @Param("id") id: string, @Param("stepId") stepId: string) {
    this.gate();
    return this.svc.completeStep(user, id, stepId);
  }

  @Post("instances/:id/cancel")
  @ApiOperation({ summary: "E21: cancel an active instance" })
  cancel(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    this.gate();
    return this.svc.cancel(user, id);
  }

  @Get("patients/:patientId")
  @ApiOperation({ summary: "E21: all pathway instances of one patient" })
  forPatient(@CurrentUser() user: JwtUser, @Param("patientId") patientId: string) {
    this.gate();
    return this.svc.forPatient(user, patientId);
  }
}
