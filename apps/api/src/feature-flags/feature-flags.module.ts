import { Global, Module } from "@nestjs/common";
import { FeatureFlagsController } from "./feature-flags.controller";
import { FeatureFlagsService } from "./feature-flags.service";
import { FeatureGuard } from "./feature.guard";
import { MarketplaceFlagSnapshotService } from "./kiorex-flag-snapshot.service";
import { MarketplaceFlagWebhookController } from "./kiorex-flag-webhook.controller";

@Global()
@Module({
  controllers: [FeatureFlagsController, MarketplaceFlagWebhookController],
  providers: [FeatureFlagsService, MarketplaceFlagSnapshotService, FeatureGuard],
  exports: [FeatureFlagsService, MarketplaceFlagSnapshotService, FeatureGuard],
})
export class FeatureFlagsModule {}
