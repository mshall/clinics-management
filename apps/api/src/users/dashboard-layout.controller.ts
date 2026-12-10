import { BadRequestException, Body, Controller, Get, Param, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { PrismaService } from "../prisma/prisma.service";
import { checkKey, cleanLayout } from "./dashboard-layout";
import { DashboardLayoutPutBodyDto } from "./user-preferences.controller.dto";

/** The signed-in person's own dashboard arrangement. The person is always the token's user: no role check, no way to name someone else. */
@ApiTags("users")
@ApiBearerAuth("bearer")
@Controller("me/preferences/dashboards")
@UseGuards(JwtAuthGuard)
export class DashboardLayoutController {
  constructor(private readonly prisma: PrismaService) {}

  @Get(":dashboardId") @ApiOperation({ summary: "The caller's saved arrangement of one dashboard (revision null when never saved)" }) @ApiOkResponse()
  async read(@CurrentUser() user: JwtUser, @Param("dashboardId") dashboardId: string, @Query("context") context: string) {
    const row = await this.row(user.userId, checkKey("dashboardId", dashboardId), checkKey("context", context));
    return { layout: row?.layout ?? null, revision: row ? String(row.revision) : null };
  }

  @Put(":dashboardId") @ApiOperation({ summary: "Save the caller's arrangement; `revision` is the one that was edited (null for a first save)" }) @ApiOkResponse()
  async save(@CurrentUser() user: JwtUser, @Param("dashboardId") dashboardId: string, @Query("context") context: string, @Body() body: DashboardLayoutPutBodyDto) {
    const id = checkKey("dashboardId", dashboardId);
    const ctx = checkKey("context", context);
    const layout = cleanLayout(body?.layout);
    if (layout.dashboardId !== id) throw new BadRequestException("layout is for another dashboard");
    const expected = body?.revision === null || body?.revision === undefined ? null : Number(body.revision);
    if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1)) throw new BadRequestException("revision is not valid");
    const key = { userId: user.userId, dashboardId: id, context: ctx };
    const saved = expected === null
      ? (await this.prisma.dashboardLayout.createMany({ data: [{ ...key, layout }], skipDuplicates: true })).count
      : (await this.prisma.dashboardLayout.updateMany({ where: { ...key, revision: expected }, data: { layout, revision: expected + 1 } })).count;
    if (saved === 1) return { ok: true, revision: String(expected === null ? 1 : expected + 1) };
    const current = await this.row(user.userId, id, ctx);
    return { ok: false, conflict: true, layout: current?.layout ?? null, revision: current ? String(current.revision) : "" };
  }

  private row(userId: string, dashboardId: string, context: string) {
    return this.prisma.dashboardLayout.findUnique({ where: { userId_dashboardId_context: { userId, dashboardId, context } } });
  }
}
