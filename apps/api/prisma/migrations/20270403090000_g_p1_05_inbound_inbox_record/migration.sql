-- G-P1-05 (additive): records of the shared inbox runner for the Clinic's inbound events. New table only; nothing existing changes.
CREATE TABLE "InboundInboxRecord" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "consumer" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InboundInboxRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InboundInboxRecord_consumer_eventId_key" ON "InboundInboxRecord"("consumer", "eventId");
CREATE INDEX "InboundInboxRecord_tenantId_consumer_state_idx" ON "InboundInboxRecord"("tenantId", "consumer", "state");
