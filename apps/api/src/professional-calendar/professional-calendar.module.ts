import { Module } from "@nestjs/common";
import { CalendarSyncService } from "./calendar-sync.service";
import { EarningsSyncService } from "./earnings-sync.service";

/** One instance of each sync for the whole app: every booking path imports this module. */
@Module({
  providers: [CalendarSyncService, EarningsSyncService],
  exports: [CalendarSyncService],
})
export class ProfessionalCalendarModule {}
