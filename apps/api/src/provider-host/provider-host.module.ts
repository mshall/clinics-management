import { Global, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { NidVerificationService } from "./nid-verification.service";
import { ClinicProviderHost } from "./provider-host.service";

/** The Clinic's single shared provider host (flags PROVIDER_<FAMILY>_ENABLED, all off). */
@Global()
@Module({ imports: [AuditModule], providers: [ClinicProviderHost, NidVerificationService], exports: [ClinicProviderHost, NidVerificationService] })
export class ProviderHostModule {}
