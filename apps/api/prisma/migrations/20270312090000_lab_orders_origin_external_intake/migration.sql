-- CreateEnum
CREATE TYPE "LabOrderOrigin" AS ENUM ('IN_PERSON', 'TELEMEDICINE');

-- CreateEnum
CREATE TYPE "ExternalLabOrderSource" AS ENUM ('PATIENT_UPLOAD', 'EXTERNAL_DOCTOR');

-- CreateEnum
CREATE TYPE "ExternalLabOrderStatus" AS ENUM ('RECEIVED', 'ADOPTED', 'REJECTED');

-- AlterTable
ALTER TABLE "ClinicalOrder" ADD COLUMN     "adoptedFromExternalId" TEXT,
ADD COLUMN     "labOrigin" "LabOrderOrigin",
ADD COLUMN     "telehealthSessionId" TEXT;

-- CreateTable
CREATE TABLE "ExternalLabOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "source" "ExternalLabOrderSource" NOT NULL,
    "status" "ExternalLabOrderStatus" NOT NULL DEFAULT 'RECEIVED',
    "verification" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "partnerKeyId" TEXT,
    "idempotencyKey" TEXT,
    "doctorName" TEXT,
    "doctorLicenceNo" TEXT,
    "facilityName" TEXT,
    "tests" JSONB NOT NULL,
    "priority" TEXT,
    "clinicalInfo" TEXT,
    "orderDate" DATE,
    "patientNote" TEXT,
    "documentKey" TEXT,
    "documentMime" TEXT,
    "documentBytes" INTEGER,
    "documentSha256" TEXT,
    "contentSha256" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "adoptedOrderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalLabOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalLabClaimCode" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "consumedOrderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalLabClaimCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalLabOrder_tenantId_status_receivedAt_idx" ON "ExternalLabOrder"("tenantId", "status", "receivedAt");

-- CreateIndex
CREATE INDEX "ExternalLabOrder_tenantId_patientId_idx" ON "ExternalLabOrder"("tenantId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalLabOrder_tenantId_source_partnerKeyId_idempotencyKe_key" ON "ExternalLabOrder"("tenantId", "source", "partnerKeyId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalLabClaimCode_codeHash_key" ON "ExternalLabClaimCode"("codeHash");

-- CreateIndex
CREATE INDEX "ExternalLabClaimCode_tenantId_patientId_idx" ON "ExternalLabClaimCode"("tenantId", "patientId");

-- AddForeignKey
ALTER TABLE "ExternalLabOrder" ADD CONSTRAINT "ExternalLabOrder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalLabOrder" ADD CONSTRAINT "ExternalLabOrder_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalLabClaimCode" ADD CONSTRAINT "ExternalLabClaimCode_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalLabClaimCode" ADD CONSTRAINT "ExternalLabClaimCode_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- An outside order is never verified by the Clinic: the database refuses anything else.
ALTER TABLE "ExternalLabOrder" ADD CONSTRAINT "ExternalLabOrder_always_unverified" CHECK ("verification" = 'UNVERIFIED');
