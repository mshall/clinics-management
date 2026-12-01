import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AuditDigestScheduler, AuditDigestService } from "./audit-digest.service";
import { AuditIntegrityController } from "./audit-integrity.controller";
import { AuditIntegrityService } from "./audit-integrity.service";
import { AuditInterceptor } from "./audit.interceptor";
import { AuditService } from "./audit.service";
import { PlatformMoneyAuditService } from "./platform-money-audit.service";

@Global()
@Module({
  controllers: [AuditIntegrityController],
  providers: [
    AuditService,
    AuditIntegrityService,
    AuditDigestService,
    AuditDigestScheduler,
    PlatformMoneyAuditService,
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
  exports: [AuditService, AuditIntegrityService, PlatformMoneyAuditService],
})
export class AuditModule {}
