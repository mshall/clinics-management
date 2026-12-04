import { BranchHoursController } from "./branch-hours.controller";
import { BranchHoursService } from "./branch-hours.service";
import { forwardRef, Module } from "@nestjs/common";
import { ClinicianVerificationModule } from "../clinician-verification/clinician-verification.module";
import { MessagingModule } from "../messaging/messaging.module";
import { SchedulingController } from "./scheduling.controller";
import { SchedulingService } from "./scheduling.service";
import { SlotService } from "./slot.service";

@Module({
  imports: [ClinicianVerificationModule, forwardRef(() => MessagingModule)],
  controllers: [SchedulingController, BranchHoursController],
  providers: [SchedulingService, SlotService, BranchHoursService],
  exports: [SchedulingService, SlotService],
})
export class SchedulingModule {}