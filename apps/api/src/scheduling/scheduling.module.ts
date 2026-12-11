import { ProfessionalCalendarModule } from "../professional-calendar/professional-calendar.module";
import { BranchHoursController } from "./branch-hours.controller";
import { BranchHoursService } from "./branch-hours.service";
import { forwardRef, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { ClinicianVerificationModule } from "../clinician-verification/clinician-verification.module";
import { MessagingModule } from "../messaging/messaging.module";
import { PrearrivalController, PublicPrearrivalController } from "./prearrival.controller";
import { PrearrivalService } from "./prearrival.service";
import { SchedulingController } from "./scheduling.controller";
import { SchedulingService } from "./scheduling.service";
import { SlotService } from "./slot.service";

@Module({
  imports: [ProfessionalCalendarModule, AuditModule, ClinicianVerificationModule, forwardRef(() => MessagingModule)],
  controllers: [SchedulingController, BranchHoursController, PrearrivalController, PublicPrearrivalController],
  providers: [SchedulingService, SlotService, BranchHoursService, PrearrivalService],
  exports: [SchedulingService, SlotService, PrearrivalService],
})
export class SchedulingModule {}