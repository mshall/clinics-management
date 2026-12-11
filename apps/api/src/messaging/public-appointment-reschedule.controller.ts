import { CalendarSyncService } from "../professional-calendar/calendar-sync.service";
import { Optional, Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { AppointmentStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppointmentRescheduleTokenService } from "./appointment-reschedule-token.service";
import { PublicAppointmentRescheduleApplyBodyDto } from "./public-appointment-reschedule.controller.dto";
import { assertNoShiftOverlap } from "../nurse/shift-overlap.contract";

@ApiTags("public")
@Controller("public/appointments/reschedule")
export class PublicAppointmentRescheduleController {
  constructor(
    private readonly tokens: AppointmentRescheduleTokenService,
    private readonly prisma: PrismaService,
    @Optional() private readonly calendarSync?: CalendarSyncService,
  ) {}

  @Get(":token")
  @ApiOperation({ summary: "KX-09 — public reschedule slot picker context" })
  summary(@Param("token") token: string) {
    return this.tokens.publicSummary(token);
  }

  @Post(":token")
  @ApiOperation({ summary: "Apply a new startsAt from the public reschedule page" })
  async apply(@Param("token") token: string, @Body() body: PublicAppointmentRescheduleApplyBodyDto) {
    const raw = body.startsAt?.trim();
    if (!raw) throw new BadRequestException("startsAt is required");
    const start = new Date(raw);
    if (Number.isNaN(start.getTime())) throw new BadRequestException("Invalid startsAt");

    const { tenantId, appointmentId } = await this.tokens.resolveAppointmentId(token);
    const apt = await this.prisma.appointment.findFirst({ where: { id: appointmentId, tenantId } });
    if (!apt) throw new BadRequestException("Appointment not found");
    if (apt.status === AppointmentStatus.CANCELLED || apt.status === AppointmentStatus.COMPLETED) {
      throw new BadRequestException("Appointment cannot be rescheduled");
    }

    const durationMs = apt.endsAt ? apt.endsAt.getTime() - apt.startsAt.getTime() : 30 * 60_000;
    const endsAt = new Date(start.getTime() + Math.max(durationMs, 15 * 60_000));

    // Professional calendar (off unless configured). The patient learns only that the time is gone, never why.
    try {
      await this.calendarSync?.reserve({ tenantId, id: appointmentId, clinicianId: apt.clinicianId, startsAt: start, endsAt });
    } catch (e) {
      if (e instanceof ConflictException) throw new ConflictException({ code: "SLOT_TAKEN", message: "That time is no longer available" });
      throw e;
    }

    await this.prisma.$transaction(async (tx) => {
      await assertNoShiftOverlap(tx, tenantId, apt.clinicianId, start, endsAt);
      // Under the clinician lock taken above: the new time must be free of other live appointments.
      const other = await tx.appointment.findFirst({
        where: {
          tenantId,
          clinicianId: apt.clinicianId,
          id: { not: appointmentId },
          status: { notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.NO_SHOW] },
          startsAt: { lt: endsAt },
          OR: [{ endsAt: { gt: start } }, { endsAt: null, startsAt: { gte: start } }],
        },
        select: { id: true },
      });
      if (other) throw new ConflictException({ code: "SLOT_TAKEN", message: "That time is no longer available" });
      await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          startsAt: start,
          endsAt,
          status: AppointmentStatus.SCHEDULED,
          whatsappConfirmedAt: null,
        },
      });
    });
    await this.tokens.markUsed(token);
    return { ok: true, startsAt: start.toISOString(), endsAt: endsAt.toISOString() };
  }
}