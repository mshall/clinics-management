import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { RecordShareModule } from "../marketplace/record-share.module";
import { MessagingModule } from "../messaging/messaging.module";
import { PublicRadiologyReferralVerifyController, RadiologyReferralsController } from "./radiology-referrals.controller";
import { RadiologyReferralsService } from "./radiology-referrals.service";
import { RxVerifyRateLimitGuard, RxVerifyThrottle } from "./rx-verify-throttle";

/** Electronic radiology referrals (Radiology programme, Clinic half). A separate module, like LabOrdersModule, so nothing else has to import it. */
@Module({
  imports: [AuditModule, MessagingModule, RecordShareModule],
  controllers: [RadiologyReferralsController, PublicRadiologyReferralVerifyController],
  providers: [RadiologyReferralsService, RxVerifyThrottle, RxVerifyRateLimitGuard],
  exports: [RadiologyReferralsService],
})
export class RadiologyReferralsModule {}
