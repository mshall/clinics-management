import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { Lenient } from "../common/lenient-dto";
import { KiorlyPayReEnrolmentService } from "./kiorly-pay-reenrolment.service";
import { KiorlyPayRefundsService } from "./kiorly-pay-refunds.service";

/** Request a refund of a Kiorly SaaS payment: no amount = the full refundable remainder. Reason mandatory (audited). */
@Lenient()
export class RequestKiorlyPayRefundBodyDto {
  @ApiPropertyOptional({ type: String, example: "150.00", description: "Decimal amount; omit for the full refundable remainder" })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  amount?: string;

  @ApiProperty({ type: String, minLength: 5, maxLength: 500 })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

/** Checker decision on a requested refund (the requester cannot decide). */
@Lenient()
export class DecideKiorlyPayRefundBodyDto {
  @ApiProperty({ type: Boolean })
  @IsBoolean()
  approve!: boolean;

  @ApiPropertyOptional({ type: String, maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

@ApiTags("admin-platform")
@ApiBearerAuth("bearer")
@Controller("admin/platform/kiorly-payments")
@UseGuards(JwtAuthGuard)
export class KiorlyPayRefundsController {
  constructor(private readonly refunds: KiorlyPayRefundsService, private readonly reEnrolment: KiorlyPayReEnrolmentService) {}

  @Get("re-enrolment")
  @ApiOperation({ summary: "WS5: which organisations with a card saved in the Clinic before the migration already have a Kiorly Pay saved method with MIT consent (read only; platform admin or platform finance)" })
  @ApiQuery({ name: "cursor", required: false, type: String })
  @ApiQuery({ name: "limit", required: false, type: Number })
  reEnrolmentReport(@CurrentUser() user: JwtUser, @Query("cursor") cursor?: string, @Query("limit") limit?: string) {
    const n = limit !== undefined && /^\d{1,3}$/.test(limit) ? Number(limit) : undefined;
    return this.reEnrolment.report(user, { cursor: cursor || undefined, limit: n });
  }

  @Get(":paymentId/refunds")
  @ApiOperation({ summary: "WS5: refunds of a Kiorly Pay SaaS payment and what is still refundable (platform admin or platform finance)" })
  list(@CurrentUser() user: JwtUser, @Param("paymentId") paymentId: string) {
    return this.refunds.list(user, paymentId);
  }

  @Post(":paymentId/refunds")
  @ApiOperation({ summary: "Maker: request a full or partial refund through Kiorly Pay (reason mandatory; a second operator approves; capped at the captured amount)" })
  request(@CurrentUser() user: JwtUser, @Param("paymentId") paymentId: string, @Body() body: RequestKiorlyPayRefundBodyDto) {
    return this.refunds.request(user, paymentId, body);
  }

  @Post("refunds/:refundId/decision")
  @HttpCode(200)
  @ApiOperation({ summary: "Checker: approve (submits to Kiorly Pay) or reject; must not be the requester. Settled only by the signed refund callback" })
  decide(@CurrentUser() user: JwtUser, @Param("refundId") refundId: string, @Body() body: DecideKiorlyPayRefundBodyDto) {
    return this.refunds.decide(user, refundId, body);
  }

  @Post("refunds/:refundId/resend")
  @HttpCode(200)
  @ApiOperation({ summary: "Re-send an approved refund whose outcome is unknown (same idempotency key: never a second refund)" })
  resend(@CurrentUser() user: JwtUser, @Param("refundId") refundId: string) {
    return this.refunds.resend(user, refundId);
  }
}
