-- Patient identity programme phase 1B: registration invites (WhatsApp/SMS/email), onboarding analytics events, import row ledger and review list, delegated relationships and booked-by columns. Additive only: new enums, new tables, nullable columns with defaults on ImportJob, PatientFamilyLink and Appointment. Nothing is altered destructively or dropped.
-- CreateEnum
CREATE TYPE "RegistrationInviteStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'OPENED', 'COMPLETED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "OnboardingChannel" AS ENUM ('MANUAL', 'ID_SCAN', 'VOICE', 'QR', 'WHATSAPP', 'KIOSK', 'PASSPORT', 'IMPORT', 'MARKETPLACE');

-- CreateEnum
CREATE TYPE "OnboardingStage" AS ENUM ('STARTED', 'COMPLETED', 'ABANDONED', 'FAILED');

-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "bookedByPatientId" TEXT,
ADD COLUMN     "bookedByRelation" TEXT;

-- AlterTable
ALTER TABLE "ImportJob" ADD COLUMN     "inputFormat" TEXT,
ADD COLUMN     "mappingJson" JSONB,
ADD COLUMN     "planJson" JSONB,
ADD COLUMN     "progressDone" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PatientFamilyLink" ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "endsAt" TIMESTAMP(3),
ADD COLUMN     "grantsJson" JSONB,
ADD COLUMN     "revokedAt" TIMESTAMP(3),
ADD COLUMN     "revokedByUserId" TEXT,
ADD COLUMN     "roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "startsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RegistrationInvite" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "status" "RegistrationInviteStatus" NOT NULL DEFAULT 'QUEUED',
    "locale" TEXT NOT NULL DEFAULT 'ar',
    "appointmentId" TEXT,
    "patientId" TEXT,
    "submissionId" TEXT,
    "contactMasked" TEXT NOT NULL,
    "contactIndex" TEXT,
    "channelsTried" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "outboundMessageId" TEXT,
    "failureCode" TEXT,
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "nextReminderAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "RegistrationInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT,
    "channel" "OnboardingChannel" NOT NULL,
    "stage" "OnboardingStage" NOT NULL,
    "durationMs" INTEGER,
    "matchOutcome" TEXT,
    "corrected" BOOLEAN,
    "duplicateConfirmed" BOOLEAN,
    "created" BOOLEAN NOT NULL DEFAULT true,
    "origin" TEXT,
    "refId" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnboardingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRowOutcome" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "matchedPatientId" TEXT,
    "status" TEXT NOT NULL,
    "patientId" TEXT,
    "payload" JSONB,
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportRowOutcome_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationInvite_linkId_key" ON "RegistrationInvite"("linkId");

-- CreateIndex
CREATE INDEX "RegistrationInvite_tenantId_clinicId_createdAt_idx" ON "RegistrationInvite"("tenantId", "clinicId", "createdAt");

-- CreateIndex
CREATE INDEX "RegistrationInvite_tenantId_status_nextReminderAt_idx" ON "RegistrationInvite"("tenantId", "status", "nextReminderAt");

-- CreateIndex
CREATE INDEX "RegistrationInvite_tenantId_contactIndex_createdAt_idx" ON "RegistrationInvite"("tenantId", "contactIndex", "createdAt");

-- CreateIndex
CREATE INDEX "RegistrationInvite_tenantId_appointmentId_idx" ON "RegistrationInvite"("tenantId", "appointmentId");

-- CreateIndex
CREATE INDEX "OnboardingEvent_tenantId_createdAt_idx" ON "OnboardingEvent"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "OnboardingEvent_tenantId_clinicId_createdAt_idx" ON "OnboardingEvent"("tenantId", "clinicId", "createdAt");

-- CreateIndex
CREATE INDEX "OnboardingEvent_tenantId_channel_stage_idx" ON "OnboardingEvent"("tenantId", "channel", "stage");

-- CreateIndex
CREATE INDEX "OnboardingEvent_tenantId_refId_idx" ON "OnboardingEvent"("tenantId", "refId");

-- CreateIndex
CREATE INDEX "ImportRowOutcome_tenantId_jobId_status_idx" ON "ImportRowOutcome"("tenantId", "jobId", "status");

-- CreateIndex
CREATE INDEX "ImportRowOutcome_tenantId_idempotencyKey_idx" ON "ImportRowOutcome"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ImportRowOutcome_jobId_rowNumber_key" ON "ImportRowOutcome"("jobId", "rowNumber");

-- AddForeignKey
ALTER TABLE "RegistrationInvite" ADD CONSTRAINT "RegistrationInvite_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationInvite" ADD CONSTRAINT "RegistrationInvite_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationInvite" ADD CONSTRAINT "RegistrationInvite_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "RegistrationLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingEvent" ADD CONSTRAINT "OnboardingEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRowOutcome" ADD CONSTRAINT "ImportRowOutcome_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRowOutcome" ADD CONSTRAINT "ImportRowOutcome_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
