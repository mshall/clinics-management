-- L-P1-1 (Laboratory programme, Clinic stream): electronic lab orders. Additive only: new enums, new tables, nullable or defaulted columns.
-- The electronic-order prescriber gate defaults to ENFORCE (fail-closed) for every organisation; it only affects the NEW issue path.
-- CreateEnum
CREATE TYPE "LabOrderPriority" AS ENUM ('ROUTINE', 'URGENT', 'STAT');

-- CreateEnum
CREATE TYPE "LabCollectionType" AS ENUM ('LAB_VISIT', 'HOME', 'EITHER');

-- CreateEnum
CREATE TYPE "LabOrderDocStatus" AS ENUM ('ISSUED', 'SUPERSEDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LabMappingProvenance" AS ENUM ('MANUAL', 'IMPORTED');

-- CreateEnum
CREATE TYPE "LabPolicyMatch" AS ENUM ('LOINC', 'CODE', 'NAME');

-- CreateEnum
CREATE TYPE "LabPolicyClass" AS ENUM ('RESTRICTED', 'CONTROLLED');

-- CreateEnum
CREATE TYPE "LabPolicyEffect" AS ENUM ('BLOCK', 'ALLOW');

-- CreateEnum
CREATE TYPE "LabResultImportStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "LabCriticalAckStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED');

-- AlterTable
ALTER TABLE "ClinicalOrder" ADD COLUMN     "clinicalInfo" TEXT,
ADD COLUMN     "collectionType" "LabCollectionType",
ADD COLUMN     "labDocStatus" "LabOrderDocStatus",
ADD COLUMN     "labOrderNumber" TEXT,
ADD COLUMN     "labPriority" "LabOrderPriority",
ADD COLUMN     "labStatus" TEXT,
ADD COLUMN     "labStatusAt" TIMESTAMP(3),
ADD COLUMN     "labVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "performingLabId" TEXT,
ADD COLUMN     "performingLabName" TEXT,
ADD COLUMN     "preferredLabId" TEXT,
ADD COLUMN     "preferredLabName" TEXT,
ADD COLUMN     "repeatOfOrderId" TEXT;

-- AlterTable
ALTER TABLE "ClinicalOrderItem" ADD COLUMN     "catalogItemId" TEXT,
ADD COLUMN     "fasting" BOOLEAN,
ADD COLUMN     "labTestCode" TEXT,
ADD COLUMN     "loincNum" TEXT,
ADD COLUMN     "specimenType" TEXT,
ADD COLUMN     "unmapped" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "labOrderRequireVerifiedPrescriber" "ErxPrescriberGate" NOT NULL DEFAULT 'ENFORCE';

-- CreateTable
CREATE TABLE "LabOrderSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "previousSnapshotId" TEXT,
    "canonicalJson" TEXT NOT NULL,
    "digestSha256" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "issuedByUserId" TEXT,
    "trustLevel" TEXT NOT NULL DEFAULT 'PLATFORM_ATTESTED',
    "prescriberVerification" TEXT,
    "status" "LabOrderDocStatus" NOT NULL DEFAULT 'ISSUED',
    "supersededAt" TIMESTAMP(3),
    "supersedeReasonCode" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReasonCode" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabOrderSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabOrderVerificationToken" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdByUserId" TEXT,
    "lastViewedAt" TIMESTAMP(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabOrderVerificationToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabTestMapping" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "catalogItemId" TEXT NOT NULL,
    "loincNum" TEXT,
    "labTestCode" TEXT,
    "specimenType" TEXT,
    "fasting" BOOLEAN,
    "provenance" "LabMappingProvenance" NOT NULL DEFAULT 'MANUAL',
    "source" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabTestMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabTestPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "matchKind" "LabPolicyMatch" NOT NULL,
    "matchValue" TEXT NOT NULL,
    "classification" "LabPolicyClass" NOT NULL,
    "effect" "LabPolicyEffect" NOT NULL DEFAULT 'BLOCK',
    "reason" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'ENGINEERING_DEFAULT_PENDING_D_L02',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabTestPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabDirectoryEntry" (
    "id" TEXT NOT NULL,
    "labId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "city" TEXT,
    "verifiedByKiorex" BOOLEAN NOT NULL DEFAULT false,
    "acceptsHome" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabDirectoryEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabResultImport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "reportVersion" INTEGER NOT NULL,
    "labId" TEXT,
    "labName" TEXT,
    "secureLink" TEXT,
    "verifyRef" TEXT,
    "signedAt" TIMESTAMP(3),
    "status" "LabResultImportStatus" NOT NULL DEFAULT 'ACTIVE',
    "withdrawnAt" TIMESTAMP(3),
    "withdrawReasonCode" TEXT,
    "structuredReceivedAt" TIMESTAMP(3),
    "followUpAppointmentId" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedByUserId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabResultImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabResultValue" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "analyteKey" TEXT NOT NULL,
    "testCode" TEXT,
    "loincNum" TEXT,
    "analyteName" TEXT NOT NULL,
    "valueType" TEXT NOT NULL,
    "valueNum" DECIMAL(24,8),
    "valueText" TEXT,
    "unit" TEXT,
    "normUnit" TEXT,
    "unitFamily" TEXT,
    "refLow" DECIMAL(24,8),
    "refHigh" DECIMAL(24,8),
    "refText" TEXT,
    "flag" TEXT,
    "method" TEXT,
    "normMethod" TEXT,
    "performingLabId" TEXT,
    "collectedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "withdrawn" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabResultValue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabCriticalAlert" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "alertId" TEXT NOT NULL,
    "orderId" TEXT,
    "clinicalOrderId" TEXT,
    "patientId" TEXT,
    "clinicId" TEXT,
    "level" INTEGER NOT NULL,
    "status" "LabCriticalAckStatus" NOT NULL DEFAULT 'OPEN',
    "escalatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedByUserId" TEXT,
    "acknowledgementNote" TEXT,

    CONSTRAINT "LabCriticalAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabInboundEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabInboundEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LabOrderSnapshot_tenantId_status_idx" ON "LabOrderSnapshot"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrderSnapshot_orderId_version_key" ON "LabOrderSnapshot"("orderId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrderVerificationToken_tokenHash_key" ON "LabOrderVerificationToken"("tokenHash");

-- CreateIndex
CREATE INDEX "LabOrderVerificationToken_tenantId_idx" ON "LabOrderVerificationToken"("tenantId");

-- CreateIndex
CREATE INDEX "LabOrderVerificationToken_orderId_idx" ON "LabOrderVerificationToken"("orderId");

-- CreateIndex
CREATE INDEX "LabOrderVerificationToken_snapshotId_idx" ON "LabOrderVerificationToken"("snapshotId");

-- CreateIndex
CREATE INDEX "LabTestMapping_tenantId_loincNum_idx" ON "LabTestMapping"("tenantId", "loincNum");

-- CreateIndex
CREATE UNIQUE INDEX "LabTestMapping_tenantId_catalogItemId_key" ON "LabTestMapping"("tenantId", "catalogItemId");

-- CreateIndex
CREATE INDEX "LabTestPolicy_tenantId_active_idx" ON "LabTestPolicy"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "LabDirectoryEntry_labId_key" ON "LabDirectoryEntry"("labId");

-- CreateIndex
CREATE INDEX "LabResultImport_tenantId_orderId_idx" ON "LabResultImport"("tenantId", "orderId");

-- CreateIndex
CREATE INDEX "LabResultImport_tenantId_patientId_idx" ON "LabResultImport"("tenantId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "LabResultImport_tenantId_reportId_reportVersion_key" ON "LabResultImport"("tenantId", "reportId", "reportVersion");

-- CreateIndex
CREATE INDEX "LabResultValue_tenantId_patientId_analyteKey_idx" ON "LabResultValue"("tenantId", "patientId", "analyteKey");

-- CreateIndex
CREATE INDEX "LabResultValue_importId_idx" ON "LabResultValue"("importId");

-- CreateIndex
CREATE INDEX "LabCriticalAlert_tenantId_status_idx" ON "LabCriticalAlert"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LabCriticalAlert_tenantId_alertId_key" ON "LabCriticalAlert"("tenantId", "alertId");

-- CreateIndex
CREATE UNIQUE INDEX "LabInboundEvent_tenantId_eventKey_key" ON "LabInboundEvent"("tenantId", "eventKey");

-- RenameForeignKey
ALTER TABLE "CreditReservation" RENAME CONSTRAINT "CreditReservation_wallet_fkey" TO "CreditReservation_walletId_fkey";

-- RenameForeignKey
ALTER TABLE "UsageUnitLedger" RENAME CONSTRAINT "UsageUnitLedger_tenant_fkey" TO "UsageUnitLedger_tenantId_fkey";

-- AddForeignKey
ALTER TABLE "LabOrderSnapshot" ADD CONSTRAINT "LabOrderSnapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderSnapshot" ADD CONSTRAINT "LabOrderSnapshot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ClinicalOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderSnapshot" ADD CONSTRAINT "LabOrderSnapshot_previousSnapshotId_fkey" FOREIGN KEY ("previousSnapshotId") REFERENCES "LabOrderSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderVerificationToken" ADD CONSTRAINT "LabOrderVerificationToken_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderVerificationToken" ADD CONSTRAINT "LabOrderVerificationToken_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ClinicalOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderVerificationToken" ADD CONSTRAINT "LabOrderVerificationToken_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "LabOrderSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabTestMapping" ADD CONSTRAINT "LabTestMapping_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabTestPolicy" ADD CONSTRAINT "LabTestPolicy_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResultImport" ADD CONSTRAINT "LabResultImport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResultImport" ADD CONSTRAINT "LabResultImport_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ClinicalOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResultValue" ADD CONSTRAINT "LabResultValue_importId_fkey" FOREIGN KEY ("importId") REFERENCES "LabResultImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabCriticalAlert" ADD CONSTRAINT "LabCriticalAlert_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "ClinicalOrder" ADD COLUMN "labOrderRef" TEXT;
CREATE INDEX "ClinicalOrder_tenantId_labOrderRef_idx" ON "ClinicalOrder"("tenantId", "labOrderRef");

-- The issued content of a lab order version can never change; only status / supersede / cancel columns move.
CREATE OR REPLACE FUNCTION prevent_lab_order_snapshot_content_update() RETURNS trigger AS $$
BEGIN
  IF NEW."canonicalJson" IS DISTINCT FROM OLD."canonicalJson"
     OR NEW."digestSha256" IS DISTINCT FROM OLD."digestSha256"
     OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."orderId" IS DISTINCT FROM OLD."orderId"
     OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
     OR NEW."validUntil" IS DISTINCT FROM OLD."validUntil"
     OR NEW."trustLevel" IS DISTINCT FROM OLD."trustLevel" THEN
    RAISE EXCEPTION 'LabOrderSnapshot content is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "LabOrderSnapshot_immutable" BEFORE UPDATE ON "LabOrderSnapshot" FOR EACH ROW EXECUTE FUNCTION prevent_lab_order_snapshot_content_update();

-- Platform default policy (fail-safe engineering placeholder until founder decision D-L02 / counsel input NH-LB-024): these tests are BLOCKED for electronic ordering unless an organisation holds an explicit ALLOW row.
INSERT INTO "LabTestPolicy" ("id","tenantId","matchKind","matchValue","classification","effect","reason","source") VALUES
 ('ltp_default_hiv',NULL,'NAME','hiv','RESTRICTED','BLOCK','HIV testing needs counselling and consent handling that the electronic order does not provide','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_abuse',NULL,'NAME','drugs of abuse','CONTROLLED','BLOCK','Toxicology and drugs-of-abuse screening is a controlled test','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_drugscreen',NULL,'NAME','drug screen','CONTROLLED','BLOCK','Toxicology and drugs-of-abuse screening is a controlled test','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_tox',NULL,'NAME','toxicology screen','CONTROLLED','BLOCK','Toxicology and drugs-of-abuse screening is a controlled test','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_paternity',NULL,'NAME','paternity','CONTROLLED','BLOCK','Paternity and identity DNA testing is restricted','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_dna',NULL,'NAME','dna test','CONTROLLED','BLOCK','Identity DNA testing is restricted','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_genetic',NULL,'NAME','genetic','RESTRICTED','BLOCK','Genetic testing needs counselling and consent handling','ENGINEERING_DEFAULT_PENDING_D_L02'),
 ('ltp_default_karyotype',NULL,'NAME','karyotype','RESTRICTED','BLOCK','Genetic testing needs counselling and consent handling','ENGINEERING_DEFAULT_PENDING_D_L02');
