import { BadRequestException, Body, Controller, ForbiddenException, Get, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@prisma/client";
import { IsObject } from "class-validator";
import { AuditService } from "../audit/audit.service";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { hasRole } from "../common/effective-roles";
import { PrismaService } from "../prisma/prisma.service";
import { getOperatingSettings, OPERATING_SETTING_DEFS, operatingSettingError } from "./operating-settings.contract";

export class OperatingSettingsDto {
  @ApiProperty({ type: Object }) @IsObject() settings!: Record<string, unknown>;
}

@ApiTags("organization")
@ApiBearerAuth("bearer")
@Controller("organization/operating-settings")
@UseGuards(JwtAuthGuard)
export class OperatingSettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private admin(user: JwtUser): string {
    if (!user.isTenantOwner && !hasRole(user, UserRole.GROUP_ADMIN)) throw new ForbiddenException("Only the organisation owner or a group administrator can see or change these settings");
    return requireTenantId(user);
  }

  @Get()
  @ApiOperation({ summary: "The organisation's operating settings with their allowed ranges and defaults" })
  @ApiOkResponse()
  async read(@CurrentUser() user: JwtUser) {
    const tenantId = this.admin(user);
    return { settings: await getOperatingSettings(this.prisma, tenantId), definitions: OPERATING_SETTING_DEFS };
  }

  @Put()
  @ApiOperation({ summary: "Change one or more operating settings; unknown or out-of-range values are refused" })
  @ApiOkResponse()
  async save(@CurrentUser() user: JwtUser, @Body() body: OperatingSettingsDto) {
    const tenantId = this.admin(user);
    const changes = Object.entries(body.settings ?? {});
    if (!changes.length) throw new BadRequestException("settings is empty");
    for (const [key, value] of changes) {
      const error = operatingSettingError(key, value);
      if (error) throw new BadRequestException({ code: "SETTING_NOT_ALLOWED", message: `${key} ${error}`, key });
    }
    const settings = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org-settings:${tenantId}`}))`;
      const next = { ...(await getOperatingSettings(tx, tenantId)), ...Object.fromEntries(changes) };
      await tx.orgOperatingSettings.upsert({ where: { tenantId }, create: { tenantId, settings: next, updatedByUserId: user.userId }, update: { settings: next, updatedByUserId: user.userId } });
      return next;
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "organization.operating_settings.update", resource: "OrgOperatingSettings", resourceId: tenantId, metadata: { changes: Object.fromEntries(changes) as Record<string, number | boolean | null> } });
    return { settings, definitions: OPERATING_SETTING_DEFS };
  }
}
