import { Module } from "@nestjs/common";
import { RecordShareModule } from "../marketplace/record-share.module";
import { MessagingModule } from "../messaging/messaging.module";
import { ClinicalController } from "./clinical.controller";
import { ClinicalService } from "./clinical.service";
import { ClinicalSafetyService } from "./clinical-safety.service";
import { ClinicalOrdersService } from "./clinical-orders.service";
import { PhysioController, PhysioPublicController } from "./physio.controller";
import { PhysioService } from "./physio.service";
import { PhysioWcController, PhysioWcPublicController } from "./physio-wc.controller";
import { PhysioWcService } from "./physio-wc.service";
import { SpecialtyPacksService } from "./specialty-packs.service";
import { RxSafetyCheckService } from "./rx-safety-check.service";
import { DrugCatalogService } from "./drug-catalog.service";
import { DrugDatasetImportService } from "./drug-dataset-import.service";
import { DrugCatalogueReconciliationService } from "./drug-catalogue-reconciliation.service";

@Module({
  imports: [MessagingModule, RecordShareModule],
  controllers: [ClinicalController, PhysioController, PhysioPublicController, PhysioWcController, PhysioWcPublicController],
  providers: [
    ClinicalService,
    ClinicalSafetyService,
    ClinicalOrdersService,
    SpecialtyPacksService,
    PhysioService,
    PhysioWcService,
    RxSafetyCheckService,
    DrugCatalogService,
    DrugDatasetImportService,
    DrugCatalogueReconciliationService,
  ],
  exports: [
    ClinicalSafetyService,
    RxSafetyCheckService,
    DrugCatalogService,
    DrugDatasetImportService,
    ClinicalOrdersService,
    SpecialtyPacksService,
  ],
})
export class ClinicalModule {}
