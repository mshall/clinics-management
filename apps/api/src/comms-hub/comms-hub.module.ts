import { Global, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { FeatureFlagsModule } from "../feature-flags/feature-flags.module";
import { CommsHubController } from "./comms-hub.controller";
import { CommsHubService } from "./comms-hub.service";

/** ADR-101 Clinic side of the single communication layer. Global so the existing senders can take it as an optional dependency. */
@Global()
@Module({ imports: [AuditModule, FeatureFlagsModule], controllers: [CommsHubController], providers: [CommsHubService], exports: [CommsHubService] })
export class CommsHubModule {}
