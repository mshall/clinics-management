-- CM09 (founder-approved): legal holds on a patient's records, a record type or the whole organisation. Additive: one new table. Nothing is ever deleted
-- by CM09 (disposal permanently disabled until counsel sets retention periods).
CREATE TABLE "RecordLegalHold" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT,
    "recordType" TEXT,
    "reason" TEXT NOT NULL,
    "placedById" TEXT NOT NULL,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releasedById" TEXT,
    CONSTRAINT "RecordLegalHold_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RecordLegalHold_tenantId_releasedAt_idx" ON "RecordLegalHold"("tenantId", "releasedAt");
ALTER TABLE "RecordLegalHold" ADD CONSTRAINT "RecordLegalHold_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
