import { Module } from "@nestjs/common";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { EncountersModule } from "../encounters/encounters.module";
import { EntitlementsModule } from "../entitlements/entitlements.module";
import { NurseModule } from "../nurse/nurse.module";
import { RevenueModule } from "../revenue/revenue.module";
import { MobileAlertsService } from "./mobile-alerts.service";
import { MobileEntitlementService } from "./mobile-entitlement.service";
import { MobilePushModule } from "./mobile-push.module";
import { MobilePushService } from "./mobile-push.service";
import { MobileUpgradeService } from "./mobile-upgrade.service";
import { MobileController } from "./mobile.controller";
import { MobilePlanGuard } from "./mobile-plan.guard";
import { MobileInterceptor } from "./mobile.interceptor";
import { MobileService } from "./mobile.service";

/** Kiorly (staff mobile app) backend: bootstrap, entitlement `mobile_staff_app`, device-bound tokens, mock push inbox, safety alerts, app aggregates. */
@Module({
  imports: [MobilePushModule, EncountersModule, EntitlementsModule, NurseModule, RevenueModule, FeatureFlagsModule],
  controllers: [MobileController],
  providers: [MobileService, MobileUpgradeService, MobileAlertsService, MobileEntitlementService, { provide: APP_GUARD, useClass: MobilePlanGuard }, { provide: APP_INTERCEPTOR, useClass: MobileInterceptor }],
  exports: [MobileEntitlementService, MobileAlertsService],
})
export class MobileModule {}
