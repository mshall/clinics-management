import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { PatientsModule } from "../patients/patients.module";
import { UserNavTabsModule } from "../user-nav-tabs/user-nav-tabs.module";
import { DOCUMENT_TEXT_PROVIDER, documentTextProviderFromEnv } from "./document-text.provider";
import { IdentityController } from "./identity.controller";
import { IdentityDraftsService } from "./identity-drafts.service";
import { IdentityEventsService } from "./identity-events.service";
import { IdentityMatchService } from "./identity-match.service";
import { IdentityRateLimiter } from "./identity-rate-limiter.service";
import { PublicRegistrationController } from "./public-registration.controller";
import { RegistrationController } from "./registration.controller";
import { RegistrationLinksService } from "./registration-links.service";
import { RegistrationSubmissionsService } from "./registration-submissions.service";

/** Patient identity programme (Clinic stream): match, completeness, onboarding drafts and QR self-registration. See Docs/PATIENT_IDENTITY_CLINIC.md. */
@Module({
  imports: [AuditModule, FeatureFlagsModule, PatientsModule, UserNavTabsModule],
  controllers: [IdentityController, RegistrationController, PublicRegistrationController],
  providers: [
    IdentityMatchService,
    IdentityDraftsService,
    IdentityEventsService,
    IdentityRateLimiter,
    RegistrationLinksService,
    RegistrationSubmissionsService,
    { provide: DOCUMENT_TEXT_PROVIDER, useFactory: documentTextProviderFromEnv },
  ],
  exports: [IdentityMatchService, IdentityEventsService],
})
export class PatientIdentityModule {}
