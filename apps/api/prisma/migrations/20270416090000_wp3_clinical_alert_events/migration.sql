-- WP3 additive: provenance and recall columns on the drug catalogue, plus alert and override evidence tables. Nothing existing is altered.
ALTER TABLE "DrugDatasetVersion" ADD COLUMN "sourceReliability" TEXT, ADD COLUMN "sourceReference" TEXT, ADD COLUMN "sourceUpdatedAt" TIMESTAMP(3);
ALTER TABLE "DrugProduct" ADD COLUMN "recalledAt" TIMESTAMP(3), ADD COLUMN "recallReason" TEXT, ADD COLUMN "withdrawnAt" TIMESTAMP(3),
  ADD COLUMN "marketAvailability" TEXT, ADD COLUMN "medicationClass" TEXT, ADD COLUMN "sourceRecordRef" TEXT, ADD COLUMN "sourceUpdatedAt" TIMESTAMP(3);

CREATE TABLE "ClinicalAlertEvent" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "encounterId" TEXT,
  "encounterMedicationId" TEXT,
  "alertType" TEXT NOT NULL,
  "severity" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "origin" TEXT NOT NULL,
  "knowledgeSourceId" TEXT NOT NULL,
  "kbVersion" TEXT NOT NULL,
  "ruleSetReviewStatus" TEXT NOT NULL DEFAULT 'UNREVIEWED',
  "ruleId" TEXT,
  "trigger" JSONB NOT NULL DEFAULT '{}',
  "resolutionStatus" TEXT NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClinicalAlertEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClinicalAlertEvent_tenantId_patientId_idx" ON "ClinicalAlertEvent"("tenantId", "patientId");
CREATE INDEX "ClinicalAlertEvent_tenantId_encounterId_idx" ON "ClinicalAlertEvent"("tenantId", "encounterId");
CREATE INDEX "ClinicalAlertEvent_encounterMedicationId_idx" ON "ClinicalAlertEvent"("encounterMedicationId");

CREATE TABLE "ClinicalOverride" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "alertEventId" TEXT NOT NULL,
  "clinicianId" TEXT NOT NULL,
  "clinicianRole" TEXT NOT NULL,
  "response" TEXT NOT NULL,
  "justification" TEXT NOT NULL,
  "resolutionStatus" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClinicalOverride_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClinicalOverride_tenantId_alertEventId_idx" ON "ClinicalOverride"("tenantId", "alertEventId");
ALTER TABLE "ClinicalOverride" ADD CONSTRAINT "ClinicalOverride_alertEventId_fkey" FOREIGN KEY ("alertEventId") REFERENCES "ClinicalAlertEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
