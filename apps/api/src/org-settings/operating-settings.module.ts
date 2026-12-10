import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { OperatingSettingsController } from "./operating-settings.controller";

@Module({ imports: [AuditModule], controllers: [OperatingSettingsController] })
export class OperatingSettingsModule {}
