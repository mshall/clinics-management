import { Module } from "@nestjs/common";
import { AuditModule } from "../../audit/audit.module";
import { CarePathwayController } from "./care-pathway.controller";
import { CarePathwayService } from "./care-pathway.service";

/** E21 care pathways (flag CARE_PATHWAY_ENABLED, default off). */
@Module({ imports: [AuditModule], controllers: [CarePathwayController], providers: [CarePathwayService] })
export class CarePathwayModule {}
