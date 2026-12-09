-- V4.1 E2: durable remittance receipts (additive). The unique (tenantId, sourceKey) is the dedupe arbiter.
CREATE TYPE "ClaimRemittanceReceiptState" AS ENUM ('RECEIVED', 'SUGGESTED', 'NEEDS_REVIEW', 'APPLIED', 'REJECTED');

CREATE TABLE "ClaimRemittanceReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "payerCompanyId" TEXT NOT NULL,
    "remittanceId" TEXT,
    "sourceKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "remittanceRef" TEXT NOT NULL,
    "lineRef" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "state" "ClaimRemittanceReceiptState" NOT NULL DEFAULT 'RECEIVED',
    "claimLineId" TEXT,
    "reason" TEXT,
    "conflictCount" INTEGER NOT NULL DEFAULT 0,
    "lastConflictHash" TEXT,
    "proposedClaimLineId" TEXT,
    "proposedByUserId" TEXT,
    "proposedNote" TEXT,
    "approvedByUserId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClaimRemittanceReceipt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ClaimRemittanceReceipt_amount_nonneg" CHECK ("amountMinor" >= 0)
);
CREATE UNIQUE INDEX "ClaimRemittanceReceipt_tenantId_sourceKey_key" ON "ClaimRemittanceReceipt"("tenantId", "sourceKey");
CREATE INDEX "ClaimRemittanceReceipt_tenantId_payerCompanyId_state_idx" ON "ClaimRemittanceReceipt"("tenantId", "payerCompanyId", "state");
CREATE INDEX "ClaimRemittanceReceipt_claimLineId_idx" ON "ClaimRemittanceReceipt"("claimLineId");
