import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { ComplianceModule } from "../compliance/compliance.module";
import { HealthTwinController } from "./health-twin.controller";
import { HealthTwinService } from "./health-twin.service";

@Module({
  imports: [AuditModule, ComplianceModule],
  controllers: [HealthTwinController],
  providers: [HealthTwinService],
})
export class HealthTwinModule {}
