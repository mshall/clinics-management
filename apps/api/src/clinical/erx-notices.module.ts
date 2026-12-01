import { Module } from "@nestjs/common";
import { ErxNoticesController, MarketplaceErxEventsController } from "./erx-notices.controller";
import { ErxNoticeService } from "./erx-notices.service";

@Module({ controllers: [ErxNoticesController], providers: [ErxNoticeService], exports: [ErxNoticeService] })
export class ErxNoticesModule {}
