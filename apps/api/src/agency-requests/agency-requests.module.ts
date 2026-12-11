import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { UserNavTabsModule } from "../user-nav-tabs/user-nav-tabs.module";
import { AGENCY_REQUESTS_CLIENT, agencyRequestsClientFromEnv } from "./agency-requests.client";
import { AgencyRequestsController } from "./agency-requests.controller";

@Module({
  imports: [AuditModule, FeatureFlagsModule, UserNavTabsModule],
  controllers: [AgencyRequestsController],
  providers: [{ provide: AGENCY_REQUESTS_CLIENT, useFactory: () => agencyRequestsClientFromEnv() }],
})
export class AgencyRequestsModule {}
