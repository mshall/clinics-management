-- Additive: one new table for clinician-confirmed body locations (Health Twin). No existing table or row changes.
CREATE TABLE "HealthTwinAnatomyConfirmation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "sourceRecordType" TEXT NOT NULL,
    "sourceRecordId" TEXT NOT NULL,
    "anatomyId" TEXT NOT NULL,
    "confirmedById" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnById" TEXT,
    CONSTRAINT "HealthTwinAnatomyConfirmation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HealthTwinAnatomyConfirmation_tenantId_patientId_idx" ON "HealthTwinAnatomyConfirmation"("tenantId", "patientId");
