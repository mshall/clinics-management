import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { RequiresSubscriptionAccess } from "../subscriptions/requires-subscription-access.decorator";
import { SubscriptionAccessGuard } from "../subscriptions/subscription-access.guard";
import { SubscriptionAccessAction } from "../subscriptions/subscription-access-policy";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { APPOINTMENTS_MUTATE_ROLES } from "../user-nav-tabs/nav-tab-module-roles";
import { VisitPlanService } from "./visit-plan.service";
import { VisitPlanAvailabilityBodyDto, VisitPlanBookBodyDto } from "./visit-plans.dto";

/** Visit plans (nurse and physiotherapy): availability from the clinician's calendar, booking the picked times, stopping a subscription's renewal. Same rights as booking appointments. */
@ApiTags("visit-plans")
@ApiBearerAuth("bearer")
@Controller("visit-plans")
@UseGuards(JwtAuthGuard, SubscriptionAccessGuard)
export class VisitPlansController {
  constructor(private readonly plans: VisitPlanService, private readonly navTabAccess: NavTabAccessService) {}

  private mutate(u: JwtUser) { return this.navTabAccess.assertMutateTab(u, "appointments", APPOINTMENTS_MUTATE_ROLES, "You do not have permission to change appointments"); }

  @Post("availability")
  @HttpCode(200)
  @ApiOperation({ summary: "Free times of the clinician for a plan (one visit, 1-3 weeks, monthly subscription, sessions) with a suggested selection" })
  async availability(@CurrentUser() u: JwtUser, @Body() b: VisitPlanAvailabilityBodyDto) {
    return this.plans.availability(requireTenantId(u), b);
  }

  @Post()
  @RequiresSubscriptionAccess(SubscriptionAccessAction.SCHEDULING_WRITE)
  @ApiOperation({ summary: "Book a visit plan on the picked times (all or nothing; 409 PLAN_TIMES_TAKEN lists times taken meanwhile)" })
  async book(@CurrentUser() u: JwtUser, @Body() b: VisitPlanBookBodyDto) {
    await this.mutate(u);
    return this.plans.book(requireTenantId(u), u, b);
  }

  @Get(":id")
  get(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.plans.view(requireTenantId(u), id);
  }

  @Post(":id/cancel-renewal")
  @HttpCode(200)
  @ApiOperation({ summary: "Stop a monthly subscription renewing; the current period stays booked" })
  async cancelRenewal(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    await this.mutate(u);
    return this.plans.cancelRenewal(requireTenantId(u), u, id);
  }
}
