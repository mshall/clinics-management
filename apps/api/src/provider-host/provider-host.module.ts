import { Global, Module } from "@nestjs/common";
import { ClinicProviderHost } from "./provider-host.service";

/** The Clinic's single shared provider host (flags PROVIDER_<FAMILY>_ENABLED, all off). */
@Global()
@Module({ providers: [ClinicProviderHost], exports: [ClinicProviderHost] })
export class ProviderHostModule {}
