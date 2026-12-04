import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { Lenient } from "../common/lenient-dto";
import { RetentionService } from "./retention.service";

@Lenient()
export class PlaceLegalHoldDto {
  @ApiPropertyOptional({ type: String, nullable: true, description: "one patient's records; omit for the whole organisation" }) @IsOptional() @IsString() patientId?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: "or the patient's MRN" }) @IsOptional() @IsString() @MaxLength(64) patientMrn?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: "PATIENT | ENCOUNTER | INVOICE | PATIENT_DOCUMENT | APPOINTMENT; omit for every type" }) @IsOptional() @IsString() recordType?: string | null;
  @ApiPropertyOptional({ type: String }) @IsString() @MaxLength(500) reason!: string;
}

/** CM09 (clinic.data_retention_v2, OFF): retention overview, erasure plans and legal holds. Owner only. Nothing is ever deleted (disposal disabled). */
@ApiTags("compliance")
@ApiBearerAuth("bearer")
@Controller("compliance/retention")
@UseGuards(JwtAuthGuard)
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get()
  @ApiOperation({ summary: "CM09: what a disposal run would find today, per record type and reason (disposal is disabled)" })
  overview(@CurrentUser() u: JwtUser) {
    return this.retention.overview(requireTenantId(u), u);
  }

  @Get("erasure-plan/:requestId")
  @ApiOperation({ summary: "CM09: for an erasure request, what could be erased and what must be kept (read only)" })
  erasurePlan(@CurrentUser() u: JwtUser, @Param("requestId") requestId: string) {
    return this.retention.erasurePlan(requireTenantId(u), u, requestId);
  }

  @Get("holds")
  holds(@CurrentUser() u: JwtUser) {
    return this.retention.listHolds(requireTenantId(u), u);
  }

  @Post("holds")
  @ApiOperation({ summary: "CM09: place a legal hold (always wins over any retention period)" })
  place(@CurrentUser() u: JwtUser, @Body() b: PlaceLegalHoldDto) {
    return this.retention.placeHold(requireTenantId(u), u, b);
  }

  @Post("holds/:id/release")
  release(@CurrentUser() u: JwtUser, @Param("id") id: string) {
    return this.retention.releaseHold(requireTenantId(u), u, id);
  }
}
