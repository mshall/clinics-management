import { Global, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { HomeVisitGeocodeService } from "./home-visit-geocode.service";
import { InsuranceProviderController } from "./insurance-provider.controller";
import { InsuranceProviderService } from "./insurance-provider.service";
import { NidVerificationService } from "./nid-verification.service";
import { ClinicProviderHost } from "./provider-host.service";
import { IdentityEventsService } from "../patient-identity/identity-events.service";
import { OutboxEventService } from "../messaging/outbox-event.service";

/** The Clinic's single shared provider host (flags PROVIDER_<FAMILY>_ENABLED, all off). */
@Global()
@Module({ imports: [AuditModule], controllers: [InsuranceProviderController], providers: [ClinicProviderHost, NidVerificationService, InsuranceProviderService, HomeVisitGeocodeService, IdentityEventsService, OutboxEventService], exports: [ClinicProviderHost, NidVerificationService, HomeVisitGeocodeService] })
export class ProviderHostModule {}
