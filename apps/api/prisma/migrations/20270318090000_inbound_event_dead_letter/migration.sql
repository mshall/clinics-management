-- E46 inbox dead-letter state for inbound lab events. Additive only: new columns with defaults on an existing table and one index.
-- Existing rows become state 'PROCESSED' (the only state that existed). Nothing is rewritten, dropped or retyped.

-- AlterTable
ALTER TABLE "LabInboundEvent" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'PROCESSED',
ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lastError" TEXT,
ADD COLUMN "lastFailedAt" TIMESTAMP(3),
ADD COLUMN "envelope" JSONB,
ADD COLUMN "replayedAt" TIMESTAMP(3),
ADD COLUMN "replayedBy" TEXT;

-- CreateIndex
CREATE INDEX "LabInboundEvent_tenantId_state_idx" ON "LabInboundEvent"("tenantId", "state");
