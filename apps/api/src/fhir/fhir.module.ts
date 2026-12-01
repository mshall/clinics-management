import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { FhirController } from "./fhir.controller";
import { FhirExportService } from "./fhir-export.service";

/** E12 read-only FHIR export (flag FHIR_EXPORT_ENABLED, default off). */
@Module({ imports: [AuditModule], controllers: [FhirController], providers: [FhirExportService] })
export class FhirModule {}
