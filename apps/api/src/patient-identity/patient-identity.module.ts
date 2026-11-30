import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { MessagingModule } from "../messaging/messaging.module";
import { PatientsModule } from "../patients/patients.module";
import { UserNavTabsModule } from "../user-nav-tabs/user-nav-tabs.module";
import { DOCUMENT_TEXT_PROVIDER, documentTextProviderFromEnv } from "./document-text.provider";
import { PAYLOAD_SCANNER, payloadScannerFromEnv } from "./upload-guard";
import { IdentityController } from "./identity.controller";
import { IdentityDraftsService } from "./identity-drafts.service";
import { IdentityEventsService } from "./identity-events.service";
import { IdentityMatchService } from "./identity-match.service";
import { IdentityRateLimiter } from "./identity-rate-limiter.service";
import { OnboardingAnalyticsController } from "./onboarding-analytics.controller";
import { OnboardingAnalyticsService } from "./onboarding-analytics.service";
import { OnboardingEventsService } from "./onboarding-events.service";
import { PatientRelationshipsController } from "./patient-relationships.controller";
import { PatientRelationshipsService } from "./patient-relationships.service";
import { PublicRegistrationController } from "./public-registration.controller";
import { RegistrationInvitesController } from "./registration-invites.controller";
import { RegistrationInvitesScheduler } from "./registration-invites.scheduler";
import { RegistrationInvitesService } from "./registration-invites.service";
import { RegistrationController } from "./registration.controller";
import { RegistrationLinksService } from "./registration-links.service";
import { RegistrationSubmissionsService } from "./registration-submissions.service";

/** Patient identity programme (Clinic stream): match, completeness, onboarding drafts and QR self-registration. See Docs/PATIENT_IDENTITY_CLINIC.md. */
@Module({
  imports: [AuditModule, FeatureFlagsModule, MessagingModule, PatientsModule, UserNavTabsModule],
  controllers: [IdentityController, RegistrationController, PublicRegistrationController, RegistrationInvitesController, OnboardingAnalyticsController, PatientRelationshipsController],
  providers: [
    IdentityMatchService,
    IdentityDraftsService,
    IdentityEventsService,
    IdentityRateLimiter,
    RegistrationLinksService,
    RegistrationSubmissionsService,
    RegistrationInvitesService,
    RegistrationInvitesScheduler,
    OnboardingEventsService,
    OnboardingAnalyticsService,
    PatientRelationshipsService,
    { provide: DOCUMENT_TEXT_PROVIDER, useFactory: documentTextProviderFromEnv },
    { provide: PAYLOAD_SCANNER, useFactory: payloadScannerFromEnv },
  ],
  exports: [IdentityMatchService, IdentityEventsService, OnboardingEventsService, RegistrationInvitesService],
})
export class PatientIdentityModule {}
