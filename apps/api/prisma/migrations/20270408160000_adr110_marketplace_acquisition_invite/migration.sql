-- ADR-110: durable marketplace invitation permission rows (additive). sentAt unused until counsel enablement.
CREATE TYPE "MarketplaceAcquisitionInviteState" AS ENUM (
  'PERMISSION_PENDING',
  'AUTHORIZED',
  'DECLINED',
  'QUEUED',
  'CANCELLED',
  'EXPIRED'
);

CREATE TABLE "MarketplaceAcquisitionInvite" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "state" "MarketplaceAcquisitionInviteState" NOT NULL DEFAULT 'PERMISSION_PENDING',
  "jti" TEXT,
  "tokenHash" TEXT,
  "permissionRequestedBy" TEXT,
  "permissionAuthorizedBy" TEXT,
  "permissionDeclinedBy" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "authorizedAt" TIMESTAMP(3),
  "declinedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "queuedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),

  CONSTRAINT "MarketplaceAcquisitionInvite_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MarketplaceAcquisitionInvite_tenantId_patientId_createdAt_idx"
  ON "MarketplaceAcquisitionInvite"("tenantId", "patientId", "createdAt");
CREATE INDEX "MarketplaceAcquisitionInvite_tenantId_state_idx"
  ON "MarketplaceAcquisitionInvite"("tenantId", "state");
CREATE INDEX "MarketplaceAcquisitionInvite_tenantId_jti_idx"
  ON "MarketplaceAcquisitionInvite"("tenantId", "jti");

ALTER TABLE "MarketplaceAcquisitionInvite"
  ADD CONSTRAINT "MarketplaceAcquisitionInvite_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
