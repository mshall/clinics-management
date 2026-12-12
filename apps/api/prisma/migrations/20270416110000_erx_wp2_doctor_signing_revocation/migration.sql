-- ERX WP2 (Digital Trust programme): explicit REVOKED status and replacement link, doctor signing enrolment, signing sessions.
-- Additive only: new enum value, nullable columns, new tables. Everything is used only behind the OFF flags ERX_LIFECYCLE_V2 and ERX_DOCTOR_SIGNING.

ALTER TYPE "RxSnapshotStatus" ADD VALUE IF NOT EXISTS 'REVOKED';

CREATE TYPE "DoctorSigningEnrolmentStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED');
CREATE TYPE "RxSigningSessionStatus" AS ENUM ('OPEN', 'AWAITING_PROVIDER', 'CONFIRMED', 'FAILED', 'EXPIRED', 'UNKNOWN_OUTCOME', 'CANCELLED');

ALTER TABLE "PrescriptionSnapshot" ADD COLUMN "revokedAt" TIMESTAMP(3);
ALTER TABLE "PrescriptionSnapshot" ADD COLUMN "revokedByUserId" TEXT;
ALTER TABLE "PrescriptionSnapshot" ADD COLUMN "revokeReason" TEXT;
ALTER TABLE "PrescriptionSnapshot" ADD COLUMN "revokeReasonCode" TEXT;
ALTER TABLE "PrescriptionSnapshot" ADD COLUMN "replacesRxId" TEXT;
ALTER TABLE "PrescriptionSnapshot" ADD COLUMN "replacedByRxId" TEXT;

CREATE TABLE "DoctorSigningEnrolment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "certificateRef" TEXT NOT NULL,
    "status" "DoctorSigningEnrolmentStatus" NOT NULL DEFAULT 'PENDING',
    "assurance" TEXT,
    "mfaMethod" TEXT,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "evidenceRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DoctorSigningEnrolment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DoctorSigningEnrolment_tenantId_userId_providerId_certificateRef_key" ON "DoctorSigningEnrolment"("tenantId", "userId", "providerId", "certificateRef");
CREATE INDEX "DoctorSigningEnrolment_tenantId_userId_status_idx" ON "DoctorSigningEnrolment"("tenantId", "userId", "status");
ALTER TABLE "DoctorSigningEnrolment" ADD CONSTRAINT "DoctorSigningEnrolment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RxSigningSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "rxVersion" INTEGER NOT NULL,
    "rxId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "enrolmentId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "documentSha256" TEXT NOT NULL,
    "contentSha256" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "status" "RxSigningSessionStatus" NOT NULL DEFAULT 'OPEN',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "providerTransactionId" TEXT,
    "evidence" JSONB,
    "failureCode" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RxSigningSession_pkey" PRIMARY KEY ("id"),
    -- a confirmed session must carry provider evidence and a time; nothing else can be "signed"
    CONSTRAINT "RxSigningSession_confirmed_needs_evidence" CHECK ("status" <> 'CONFIRMED' OR ("confirmedAt" IS NOT NULL AND "providerTransactionId" IS NOT NULL AND "evidence" IS NOT NULL)),
    CONSTRAINT "RxSigningSession_hashes_hex" CHECK ("documentSha256" ~ '^[a-f0-9]{64}$' AND "contentSha256" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "RxSigningSession_nonce_key" ON "RxSigningSession"("nonce");
CREATE INDEX "RxSigningSession_tenantId_encounterId_rxVersion_idx" ON "RxSigningSession"("tenantId", "encounterId", "rxVersion");
CREATE INDEX "RxSigningSession_tenantId_doctorUserId_idx" ON "RxSigningSession"("tenantId", "doctorUserId");
ALTER TABLE "RxSigningSession" ADD CONSTRAINT "RxSigningSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RxSigningSession" ADD CONSTRAINT "RxSigningSession_enrolmentId_fkey" FOREIGN KEY ("enrolmentId") REFERENCES "DoctorSigningEnrolment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
