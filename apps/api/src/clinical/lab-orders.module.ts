import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { RecordShareModule } from "../marketplace/record-share.module";
import { MessagingModule } from "../messaging/messaging.module";
import { LabOrdersController, PublicLabOrderVerifyController } from "./lab-orders.controller";
import { LabOrdersService } from "./lab-orders.service";
import { KiorexLabOrderSync } from "./kiorex-lab-order-sync";
import { LabResultsService } from "./lab-results.service";
import { RxVerifyRateLimitGuard, RxVerifyThrottle } from "./rx-verify-throttle";

/** L-P1-1 electronic laboratory orders. A separate module (like RxShareModule) so MarketplaceModule can import it for the inbound lab events without a cycle. */
@Module({
  imports: [AuditModule, MessagingModule, RecordShareModule],
  controllers: [LabOrdersController, PublicLabOrderVerifyController],
  providers: [LabOrdersService, KiorexLabOrderSync, LabResultsService, RxVerifyThrottle, RxVerifyRateLimitGuard],
  exports: [LabOrdersService, LabResultsService],
})
export class LabOrdersModule {}
