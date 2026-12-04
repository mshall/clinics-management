import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { ComplianceController } from "./compliance.controller";
import { ComplianceService } from "./compliance.service";
import { ConsentPolicyService } from "./consent-policy.service";
import { RetentionController } from "./retention.controller";
import { RetentionService } from "./retention.service";

@Module({
  imports: [AuditModule],
  controllers: [ComplianceController, RetentionController],
  providers: [ComplianceService, ConsentPolicyService, RetentionService],
  exports: [ConsentPolicyService],
})
export class ComplianceModule {}