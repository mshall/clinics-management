import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ClaimBatchStatus } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { JwtUser } from "../auth/jwt-user";
import { requireTenantId } from "../auth/require-tenant";
import { EntitlementGuard } from "../entitlements/entitlement.guard";
import { RequiresEntitlement } from "../entitlements/requires-entitlement.decorator";
import { FeatureGuard, RequiresFeature } from "../feature-flags/feature-flags-public";
import { ClaimsService } from "./claims.service";
import {
  ClaimsUpsertPayerBodyDto,
  ClaimsCreateBatchBodyDto,
  ClaimsRejectLineBodyDto,
  ClaimsImportRemittanceBodyDto,
  ClaimsProposeReceiptResolutionBodyDto,
  ClaimsApproveReceiptBodyDto,
  ClaimsReceiptReasonBodyDto,
  ClaimsImportStatementCsvBodyDto,
  ClaimsRemittanceCsvPreviewBodyDto,
} from "./claims.controller.dto";

/** MN-05 — company contracts & TPA claims. */
@ApiTags("claims")
@ApiBearerAuth("bearer")
@UseGuards(JwtAuthGuard, EntitlementGuard, FeatureGuard)
@RequiresEntitlement("mod_invoices")
@Controller("claims")
export class ClaimsController {
  constructor(private readonly claims: ClaimsService) {}

  @Get("payers")
  @ApiOperation({ summary: "Active payer companies for the tenant" })
  listPayers(@CurrentUser() user: JwtUser) {
    return this.claims.listPayers(requireTenantId(user));
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("payers")
  @ApiOperation({ summary: "Create or update a payer company" })
  upsertPayer(
    @CurrentUser() user: JwtUser,
    @Body() body: ClaimsUpsertPayerBodyDto,
  ) {
    return this.claims.upsertPayer(requireTenantId(user), user, body);
  }

  @Get("batches")
  @ApiOperation({ summary: "Claim batches" })
  listBatches(
    @CurrentUser() user: JwtUser,
    @Query("payerCompanyId") payerCompanyId?: string,
    @Query("status") status?: ClaimBatchStatus,
  ) {
    return this.claims.listBatches(requireTenantId(user), { payerCompanyId, status });
  }

  @Get("batches/:id")
  @ApiOperation({ summary: "Claim batch detail with lines and remittances" })
  getBatch(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.claims.getBatch(requireTenantId(user), id);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("batches")
  @ApiOperation({ summary: "Create a draft claim batch from payer invoices in a period" })
  createBatch(
    @CurrentUser() user: JwtUser,
    @Body()
    body: ClaimsCreateBatchBodyDto,
  ) {
    return this.claims.createBatch(requireTenantId(user), user, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("batches/:id/submit")
  @ApiOperation({ summary: "Submit batch + queue the payer claim invoice outbox (no tax-authority reporting)" })
  submitBatch(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.claims.submitBatch(requireTenantId(user), user, id);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("lines/:id/reject")
  @ApiOperation({ summary: "Reject a claim line with a reason" })
  rejectLine(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: ClaimsRejectLineBodyDto) {
    return this.claims.rejectLine(requireTenantId(user), user, id, body.reason);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("lines/:id/resubmit")
  @ApiOperation({ summary: "Resubmit a rejected claim line" })
  resubmitLine(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.claims.resubmitLine(requireTenantId(user), user, id);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Get("batches/:id/export.csv")
  @ApiOperation({ summary: "Export claim batch as CSV for manual/file-based partner submission" })
  exportBatchCsv(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.claims.exportBatchCsv(requireTenantId(user), user, id);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances/preview-csv")
  @ApiOperation({ summary: "Dry-run remittance CSV match (no writes)" })
  previewRemittanceCsv(@CurrentUser() user: JwtUser, @Body() body: ClaimsRemittanceCsvPreviewBodyDto) {
    return this.claims.previewRemittanceCsvFile(requireTenantId(user), user, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances")
  @ApiOperation({ summary: "Import a remittance and auto-match claim lines" })
  importRemittance(
    @CurrentUser() user: JwtUser,
    @Body()
    body: ClaimsImportRemittanceBodyDto,
  ) {
    return this.claims.importRemittance(requireTenantId(user), user, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Get("remittances/review")
  @ApiOperation({ summary: "Remittance receipts awaiting review (suggested / unmatched / conflicting)" })
  listReviewReceipts(@CurrentUser() user: JwtUser, @Query("payerCompanyId") payerCompanyId?: string) {
    return this.claims.listReviewReceipts(requireTenantId(user), user, { payerCompanyId });
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances/receipts/:id/propose")
  @ApiOperation({ summary: "Maker: propose the claim line a reviewable receipt settles (no money moves)" })
  proposeReceiptResolution(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: ClaimsProposeReceiptResolutionBodyDto) {
    return this.claims.proposeReceiptResolution(requireTenantId(user), user, id, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances/receipts/:id/approve")
  @ApiOperation({ summary: "Checker (not the maker): apply one exact proposal version once" })
  approveReceiptResolution(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: ClaimsApproveReceiptBodyDto) {
    return this.claims.approveReceiptResolution(requireTenantId(user), user, id, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances/receipts/:id/propose-reversal")
  @ApiOperation({ summary: "Maker: propose reversing an applied receipt (compensating entry on approval)" })
  proposeReceiptReversal(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: ClaimsReceiptReasonBodyDto) {
    return this.claims.proposeReceiptReversal(requireTenantId(user), user, id, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances/receipts/:id/revoke")
  @ApiOperation({ summary: "Withdraw a receipt that was never applied" })
  revokeReceipt(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() body: ClaimsReceiptReasonBodyDto) {
    return this.claims.revokeReceipt(requireTenantId(user), user, id, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Post("remittances/import-csv")
  @ApiOperation({ summary: "Manual payer statement import (CSV), durable and replay-safe" })
  importStatementCsv(@CurrentUser() user: JwtUser, @Body() body: ClaimsImportStatementCsvBodyDto) {
    return this.claims.importStatementCsv(requireTenantId(user), user, body);
  }

  @RequiresFeature("clinic.payers_tpa")
  @Get("control-center/queues")
  @ApiOperation({ summary: "Insurance Control Center work queues" })
  insuranceQueues(@CurrentUser() user: JwtUser) {
    return this.claims.insuranceQueues(requireTenantId(user), user);
  }
}
