import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { StorageModule } from "../storage/storage.module";
import { ClinicianVerificationController } from "./clinician-verification.controller";
import { ClinicianVerificationService } from "./clinician-verification.service";
import { PlatformVerificationsController } from "./platform-verifications.controller";
import { ProfessionController } from "./profession.controller";
import { ProfessionReverificationScheduler } from "./profession-reverification.scheduler";
import { ProfessionReverificationService } from "./profession-reverification.service";
import { LicenceExpiryScheduler } from "./licence-expiry.scheduler";
import { LicenceExpiryService } from "./licence-expiry.service";
import { CredentialLifecycleService } from "./credential-lifecycle.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { OnboardingWorkflowModule } from "../onboarding/workflow/onboarding-workflow.module";

@Module({
  imports: [StorageModule, AuditModule, FeatureFlagsModule, OnboardingWorkflowModule],
  controllers: [ClinicianVerificationController, PlatformVerificationsController, ProfessionController],
  providers: [ClinicianVerificationService, ProfessionReverificationService, ProfessionReverificationScheduler, LicenceExpiryService, LicenceExpiryScheduler, CredentialLifecycleService, OutboxEventService],
  exports: [ClinicianVerificationService, ProfessionReverificationService],
})
export class ClinicianVerificationModule {}