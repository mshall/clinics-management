import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { SubscriptionAccessGuard } from "../subscriptions/subscription-access.guard";
import { RequiresSubscriptionAccess } from "../subscriptions/requires-subscription-access.decorator";
import { SubscriptionAccessAction } from "../subscriptions/subscription-access-policy";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from "@nestjs/swagger";
import { AppointmentStatus } from "@prisma/client";
import { IsEnum, IsOptional, IsString, MaxLength } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { APPOINTMENTS_MUTATE_ROLES, APPOINTMENTS_VIEW_ROLES } from "../user-nav-tabs/nav-tab-module-roles";
import { AppointmentsService } from "./appointments.service";
import { AppointmentDto } from "./dto/appointment.dto";
import { CreateAppointmentDto } from "./dto/create-appointment.dto";
import { UpdateAppointmentDto } from "./dto/update-appointment.dto";

class PatchAppointmentStatusDto {
  @ApiProperty({ enum: AppointmentStatus })
  @IsEnum(AppointmentStatus)
  status!: AppointmentStatus;

  @ApiPropertyOptional({ description: "Required when cancelling a Kiorly marketplace booking (shown to the patient)" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  cancellationReason?: string;
}

@ApiTags("appointments")
@ApiBearerAuth("bearer")
@Controller("appointments")
@UseGuards(JwtAuthGuard, SubscriptionAccessGuard)
export class AppointmentsController {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly navTabAccess: NavTabAccessService,
  ) {}

  private async assertView(user: JwtUser): Promise<void> {
    await this.navTabAccess.assertViewTab(
      user,
      "appointments",
      APPOINTMENTS_VIEW_ROLES,
      "You do not have permission to view appointments",
    );
  }

  private async assertMutate(user: JwtUser): Promise<void> {
    await this.navTabAccess.assertMutateTab(
      user,
      "appointments",
      APPOINTMENTS_MUTATE_ROLES,
      "You do not have permission to change appointments",
    );
  }

  private async assertDelete(user: JwtUser): Promise<void> {
    await this.navTabAccess.assertDeleteTab(
      user,
      "appointments",
      APPOINTMENTS_MUTATE_ROLES,
      "Your access level for appointments does not include delete",
    );
  }

  @Get()
  @ApiOperation({ summary: "List appointments" })
  @ApiOkResponse({ description: "{ items, total, page, pageSize, totalPages }" })
  async list(
    @CurrentUser() user: JwtUser,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("patientMrn") patientMrn?: string,
    @Query("patientSearch") patientSearch?: string,
    @Query("patientId") patientId?: string,
    @Query("status") status?: string,
    @Query("clinicId") clinicId?: string,
    @Query("sortBy") sortBy?: string,
    @Query("sortOrder") sortOrder?: string,
    @Query("bookableOnly") bookableOnly?: string,
    @Query("bookingSource") bookingSource?: string
  ) {
    await this.assertView(user);
    return this.appointments.list(
      requireTenantId(user),
      page,
      pageSize,
      from,
      to,
      patientMrn,
      patientSearch,
      patientId,
      status,
      clinicId,
      sortBy,
      sortOrder,
      bookableOnly,
      bookingSource,
      user
    );
  }

  @Get("scheduling-conflicts")
  @ApiOperation({ summary: "List overlapping appointments for a clinician and time window" })
  @ApiOkResponse({ type: [AppointmentDto] })
  async schedulingConflicts(
    @CurrentUser() user: JwtUser,
    @Query("clinicianId") clinicianId: string,
    @Query("startsAt") startsAt: string,
    @Query("endsAt") endsAt?: string,
  ) {
    await this.assertView(user);
    return this.appointments.listSchedulingConflicts(
      requireTenantId(user),
      user,
      clinicianId,
      startsAt,
      endsAt,
    );
  }

  @Post()
  @RequiresSubscriptionAccess(SubscriptionAccessAction.SCHEDULING_WRITE)
  @ApiOperation({ summary: "Book appointment" })
  @ApiCreatedResponse({ type: AppointmentDto })
  async create(@CurrentUser() user: JwtUser, @Body() body: CreateAppointmentDto) {
    await this.assertMutate(user);
    return this.appointments.create(requireTenantId(user), user, body);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get appointment by id" })
  @ApiOkResponse({ type: AppointmentDto })
  async getOne(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    await this.assertView(user);
    return this.appointments.getById(requireTenantId(user), id, user);
  }

  @Patch(":id/status")
  @RequiresSubscriptionAccess(SubscriptionAccessAction.SCHEDULING_WRITE)
  @ApiOperation({ summary: "Update appointment status" })
  @ApiOkResponse({ type: AppointmentDto })
  async patchStatus(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: PatchAppointmentStatusDto) {
    await this.assertMutate(user);
    return this.appointments.updateStatus(requireTenantId(user), id, body.status, user, body.cancellationReason);
  }

  @Patch(":id")
  @RequiresSubscriptionAccess(SubscriptionAccessAction.SCHEDULING_WRITE)
  @ApiOperation({ summary: "Update appointment (not allowed when completed or cancelled)" })
  @ApiOkResponse({ type: AppointmentDto })
  async update(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: UpdateAppointmentDto) {
    await this.assertMutate(user);
    return this.appointments.update(requireTenantId(user), id, body, user);
  }

  @Delete(":id")
  @ApiOperation({ summary: "Delete appointment (group admin, supervisor, call center)" })
  @ApiOkResponse({ description: "{ ok: true, id }" })
  async remove(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    await this.assertDelete(user);
    return this.appointments.delete(requireTenantId(user), id, user);
  }
}
