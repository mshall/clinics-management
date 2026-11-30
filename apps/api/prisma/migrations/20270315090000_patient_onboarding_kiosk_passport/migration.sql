-- Patient onboarding phase 1 (kiosk, Health Passport scan, offline drafts, emergency patients). Additive: new columns with defaults, five new tables; the only relaxation is RegistrationSubmission.linkId (kiosk submissions have no registration link).
ALTER TABLE "Patient" ADD COLUMN     "approxAgeYears" INTEGER,
ADD COLUMN     "isEmergency" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RegistrationSubmission" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'QR',
ADD COLUMN     "kioskSessionId" TEXT,
ADD COLUMN     "queueNumber" INTEGER,
ALTER COLUMN "linkId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "PatientExternalRef" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "system" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientExternalRef_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PassportScan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT,
    "userId" TEXT NOT NULL,
    "workflow" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "kiorexApprovalId" TEXT,
    "kiorexPatientRef" TEXT,
    "grantedFields" TEXT[],
    "payload" JSONB,
    "outcome" TEXT,
    "confirmedPatientId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "PassportScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KioskSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KioskSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KioskQueueCounter" (
    "clinicId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KioskQueueCounter_pkey" PRIMARY KEY ("clinicId","day")
);

-- CreateTable
CREATE TABLE "PatientCreateIdempotency" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientCreateIdempotency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatientExternalRef_tenantId_patientId_idx" ON "PatientExternalRef"("tenantId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientExternalRef_tenantId_system_value_key" ON "PatientExternalRef"("tenantId", "system", "value");

-- CreateIndex
CREATE UNIQUE INDEX "PatientExternalRef_patientId_system_key" ON "PatientExternalRef"("patientId", "system");

-- CreateIndex
CREATE INDEX "PassportScan_tenantId_userId_createdAt_idx" ON "PassportScan"("tenantId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "PassportScan_tenantId_status_expiresAt_idx" ON "PassportScan"("tenantId", "status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "KioskSession_tokenHash_key" ON "KioskSession"("tokenHash");

-- CreateIndex
CREATE INDEX "KioskSession_tenantId_clinicId_createdAt_idx" ON "KioskSession"("tenantId", "clinicId", "createdAt");

-- CreateIndex
CREATE INDEX "PatientCreateIdempotency_createdAt_idx" ON "PatientCreateIdempotency"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PatientCreateIdempotency_tenantId_keyHash_key" ON "PatientCreateIdempotency"("tenantId", "keyHash");

-- CreateIndex
CREATE INDEX "RegistrationSubmission_tenantId_channel_status_idx" ON "RegistrationSubmission"("tenantId", "channel", "status");

-- AddForeignKey
ALTER TABLE "PatientExternalRef" ADD CONSTRAINT "PatientExternalRef_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientExternalRef" ADD CONSTRAINT "PatientExternalRef_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassportScan" ADD CONSTRAINT "PassportScan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KioskSession" ADD CONSTRAINT "KioskSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KioskSession" ADD CONSTRAINT "KioskSession_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KioskQueueCounter" ADD CONSTRAINT "KioskQueueCounter_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientCreateIdempotency" ADD CONSTRAINT "PatientCreateIdempotency_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

