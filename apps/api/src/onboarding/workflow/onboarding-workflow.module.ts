import { Module } from "@nestjs/common";
import { AuditModule } from "../../audit/audit.module";
import { ClinicOnboardingWorkflowService } from "./clinic-onboarding-workflow.service";
import { MockProviderApplicationPort, ProviderApplicationPort } from "./provider-application.port";

/** Wave 3: the onboarding workflow on its own, so verification (PRVER) and onboarding (ON-04) both use it without importing each other. */
@Module({
  imports: [AuditModule],
  providers: [ClinicOnboardingWorkflowService, { provide: ProviderApplicationPort, useClass: MockProviderApplicationPort }],
  exports: [ClinicOnboardingWorkflowService],
})
export class OnboardingWorkflowModule {}
