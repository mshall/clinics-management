-- E31-G1: opt-in idempotency for split payments. Additive only: three nullable columns on BillingPayment and a unique index.
-- Every existing row has NULL in all three (a unique index ignores NULLs), so nothing is rewritten, backfilled or constrained.

-- AlterTable
ALTER TABLE "BillingPayment" ADD COLUMN "idempotencyKeyHash" TEXT,
ADD COLUMN "idempotencyBodyHash" TEXT,
ADD COLUMN "idempotencyResult" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "BillingPayment_tenantId_idempotencyKeyHash_key" ON "BillingPayment"("tenantId", "idempotencyKeyHash");
