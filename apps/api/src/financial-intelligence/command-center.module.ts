import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { EntitlementsModule } from "../entitlements/entitlements.module";
import { CommandCenterController } from "./command-center.controller";
import { CommandCenterService } from "./command-center.service";
import { ClinicAccountingService } from "./clinic-accounting.service";

@Module({
  imports: [AuditModule, EntitlementsModule],
  controllers: [CommandCenterController],
  providers: [CommandCenterService, ClinicAccountingService],
})
export class CommandCenterModule {}
