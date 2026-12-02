-- ADR-101 (Clinic brief B): additive only. Per-organisation hub mode, the durable comms outbox and the callback inbox.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "commsHubMode" TEXT;

CREATE TABLE IF NOT EXISTS "CommsOutbox" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL DEFAULT 'epoch'::timestamp,
    "communicationId" TEXT,
    "acceptStatus" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommsOutbox_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CommsOutbox_tenantId_idempotencyKey_key" ON "CommsOutbox"("tenantId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "CommsOutbox_state_nextAttemptAt_idx" ON "CommsOutbox"("state", "nextAttemptAt");

CREATE TABLE IF NOT EXISTS "CommsInboundEvent" (
    "eventId" TEXT NOT NULL,
    "tenantId" TEXT,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommsInboundEvent_pkey" PRIMARY KEY ("eventId")
);
