import { Body, Controller, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import { LabDirectoryDto, LabInboundEventDto } from "../clinical/lab-orders.dto";
import { LabResultsService } from "../clinical/lab-results.service";
import { MarketplaceAuthGuard } from "./marketplace-auth.guard";

/**
 * L-P1-1 inbound lab events from Kiorex (contracts 1.17.0): LabOrderStatusChanged, LabResultReleased, LabStructuredResultsShared,
 * LabCriticalEscalated, LabReportRevoked. Signed marketplace client like the rest of marketplace/v1. Idempotent per event.
 */
@ApiTags("marketplace")
@Controller("marketplace/v1/lab-order-documents")
@UseGuards(MarketplaceAuthGuard)
@ApiHeader({ name: "X-Kiorly-Client-Key", required: true })
@ApiHeader({ name: "X-Kiorly-Client-Secret", required: true })
@ApiHeader({ name: "X-Kiorly-Timestamp", required: true })
@ApiHeader({ name: "X-Kiorly-Nonce", required: true })
@ApiHeader({ name: "X-Kiorly-Signature", required: true })
export class MarketplaceLabEventsController {
  constructor(private readonly results: LabResultsService) {}

  @Post("events")
  @HttpCode(200)
  @ApiOperation({ summary: "Kiorex relays a lab event about an electronic lab order (envelope: {type, eventId?, data})" })
  event(@Body() body: LabInboundEventDto) {
    return this.results.handleInbound(body);
  }

  @Post("directory")
  @HttpCode(200)
  @ApiOperation({ summary: "Kiorex feed of laboratories a doctor may choose; `verifiedByKiorex` is set only here" })
  directory(@Body() body: LabDirectoryDto) {
    return this.results.upsertDirectory(body);
  }
}
