-- Patient identity programme (Clinic stream): self-registration links and submissions. Additive only: two enums, two tables, two name-prefix indexes on Patient. No existing column is altered or dropped.
-- CreateEnum
CREATE TYPE "RegistrationLinkKind" AS ENUM ('BRANCH_PERMANENT', 'SESSION');

-- CreateEnum
CREATE TYPE "RegistrationSubmissionStatus" AS ENUM ('PENDING_REVIEW', 'ACCEPTED', 'REJECTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "RegistrationLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "kind" "RegistrationLinkKind" NOT NULL,
    "kid" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationSubmission" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "status" "RegistrationSubmissionStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "payload" JSONB NOT NULL,
    "consentNoticeVersion" TEXT NOT NULL,
    "consentAcceptedAt" TIMESTAMP(3) NOT NULL,
    "queueRef" TEXT NOT NULL,
    "createdPatientId" TEXT,
    "matchedPatientId" TEXT,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RegistrationLink_tenantId_clinicId_createdAt_idx" ON "RegistrationLink"("tenantId", "clinicId", "createdAt");

-- CreateIndex
CREATE INDEX "RegistrationLink_tenantId_revokedAt_idx" ON "RegistrationLink"("tenantId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationSubmission_idempotencyKey_key" ON "RegistrationSubmission"("idempotencyKey");

-- CreateIndex
CREATE INDEX "RegistrationSubmission_tenantId_status_createdAt_idx" ON "RegistrationSubmission"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "RegistrationSubmission_tenantId_clinicId_status_idx" ON "RegistrationSubmission"("tenantId", "clinicId", "status");

-- CreateIndex
CREATE INDEX "RegistrationSubmission_tenantId_queueRef_idx" ON "RegistrationSubmission"("tenantId", "queueRef");

-- CreateIndex
CREATE INDEX "RegistrationSubmission_linkId_idx" ON "RegistrationSubmission"("linkId");

-- CreateIndex
CREATE INDEX "Patient_tenantId_firstNameEn_idx" ON "Patient"("tenantId", "firstNameEn");

-- CreateIndex
CREATE INDEX "Patient_tenantId_firstNameAr_idx" ON "Patient"("tenantId", "firstNameAr");

-- AddForeignKey
ALTER TABLE "RegistrationLink" ADD CONSTRAINT "RegistrationLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationLink" ADD CONSTRAINT "RegistrationLink_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationSubmission" ADD CONSTRAINT "RegistrationSubmission_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationSubmission" ADD CONSTRAINT "RegistrationSubmission_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationSubmission" ADD CONSTRAINT "RegistrationSubmission_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "RegistrationLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
