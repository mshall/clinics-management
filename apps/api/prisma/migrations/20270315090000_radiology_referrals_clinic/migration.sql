-- Radiology programme, Clinic half: electronic radiology referrals (immutable hashed snapshot per version, hashed patient reference token). Additive only:
-- new enums, new tables, one new RecordShareScope value, one defaulted Tenant column. The prescriber gate defaults to ENFORCE (fail-closed) and only affects the NEW issue path.

-- CreateEnum
CREATE TYPE "RadiologyReferralStatus" AS ENUM ('DRAFT', 'ISSUED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RadiologyReferralDocStatus" AS ENUM ('ISSUED', 'SUPERSEDED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "RecordShareScope" ADD VALUE 'RADIOLOGY_REFERRALS';

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "radiologyReferralRequireVerifiedPrescriber" "ErxPrescriberGate" NOT NULL DEFAULT 'ENFORCE';

-- CreateTable
CREATE TABLE "RadiologyReferral" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "encounterId" TEXT,
    "createdByUserId" TEXT,
    "status" "RadiologyReferralStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "modality" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'ROUTINE',
    "clinicalInfo" TEXT,
    "exams" JSONB NOT NULL,
    "preferredCentreId" TEXT,
    "preferredCentreName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RadiologyReferral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RadiologyReferralSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "previousSnapshotId" TEXT,
    "canonicalJson" TEXT NOT NULL,
    "digestSha256" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "issuedByUserId" TEXT,
    "trustLevel" TEXT NOT NULL DEFAULT 'PLATFORM_ATTESTED',
    "prescriberVerification" TEXT,
    "status" "RadiologyReferralDocStatus" NOT NULL DEFAULT 'ISSUED',
    "supersededAt" TIMESTAMP(3),
    "supersedeReasonCode" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReasonCode" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RadiologyReferralSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RadiologyReferralVerificationToken" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdByUserId" TEXT,
    "lastViewedAt" TIMESTAMP(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RadiologyReferralVerificationToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RadiologyReferral_tenantId_patientId_status_idx" ON "RadiologyReferral"("tenantId", "patientId", "status");

-- CreateIndex
CREATE INDEX "RadiologyReferral_tenantId_encounterId_idx" ON "RadiologyReferral"("tenantId", "encounterId");

-- CreateIndex
CREATE INDEX "RadiologyReferralSnapshot_tenantId_status_idx" ON "RadiologyReferralSnapshot"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RadiologyReferralSnapshot_referralId_version_key" ON "RadiologyReferralSnapshot"("referralId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "RadiologyReferralVerificationToken_tokenHash_key" ON "RadiologyReferralVerificationToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RadiologyReferralVerificationToken_tenantId_idx" ON "RadiologyReferralVerificationToken"("tenantId");

-- CreateIndex
CREATE INDEX "RadiologyReferralVerificationToken_referralId_idx" ON "RadiologyReferralVerificationToken"("referralId");

-- CreateIndex
CREATE INDEX "RadiologyReferralVerificationToken_snapshotId_idx" ON "RadiologyReferralVerificationToken"("snapshotId");

-- AddForeignKey
ALTER TABLE "RadiologyReferral" ADD CONSTRAINT "RadiologyReferral_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferral" ADD CONSTRAINT "RadiologyReferral_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferral" ADD CONSTRAINT "RadiologyReferral_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferralSnapshot" ADD CONSTRAINT "RadiologyReferralSnapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferralSnapshot" ADD CONSTRAINT "RadiologyReferralSnapshot_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "RadiologyReferral"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferralSnapshot" ADD CONSTRAINT "RadiologyReferralSnapshot_previousSnapshotId_fkey" FOREIGN KEY ("previousSnapshotId") REFERENCES "RadiologyReferralSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferralVerificationToken" ADD CONSTRAINT "RadiologyReferralVerificationToken_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferralVerificationToken" ADD CONSTRAINT "RadiologyReferralVerificationToken_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "RadiologyReferral"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RadiologyReferralVerificationToken" ADD CONSTRAINT "RadiologyReferralVerificationToken_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "RadiologyReferralSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A snapshot's content is immutable; only its state (status, supersede, cancel) may change.
CREATE OR REPLACE FUNCTION prevent_radiology_referral_snapshot_content_update() RETURNS trigger AS $$
BEGIN
  IF NEW."canonicalJson" IS DISTINCT FROM OLD."canonicalJson"
     OR NEW."digestSha256" IS DISTINCT FROM OLD."digestSha256"
     OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."referralId" IS DISTINCT FROM OLD."referralId"
     OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
     OR NEW."validUntil" IS DISTINCT FROM OLD."validUntil"
     OR NEW."trustLevel" IS DISTINCT FROM OLD."trustLevel" THEN
    RAISE EXCEPTION 'RadiologyReferralSnapshot content is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "RadiologyReferralSnapshot_immutable" BEFORE UPDATE ON "RadiologyReferralSnapshot" FOR EACH ROW EXECUTE FUNCTION prevent_radiology_referral_snapshot_content_update();
