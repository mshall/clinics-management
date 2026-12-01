import { Global, Module } from "@nestjs/common";
import { ObservabilityHealthService } from "./observability-health.service";
import { SloController } from "./slo/slo.controller";
import { SloService } from "./slo/slo.service";

@Global()
@Module({
  controllers: [SloController],
  providers: [ObservabilityHealthService, SloService],
  exports: [ObservabilityHealthService, SloService],
})
export class ObservabilityModule {}