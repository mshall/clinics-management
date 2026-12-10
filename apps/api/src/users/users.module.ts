import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { DashboardLayoutController } from "./dashboard-layout.controller";
import { InvitationsController, PublicInvitationsController } from "./invitations/invitations.controller";
import { InvitationsService } from "./invitations/invitations.service";
import { UserPreferencesController } from "./user-preferences.controller";
import { UserPreferencesService } from "./user-preferences.service";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

@Module({
  imports: [AuditModule],
  controllers: [UsersController, UserPreferencesController, DashboardLayoutController, InvitationsController, PublicInvitationsController],
  providers: [UsersService, UserPreferencesService, InvitationsService, OutboxEventService],
})
export class UsersModule {}
