-- FC-WC S03 (contracts 1.62.0 clinic.digital_forms): clinic-authored forms, signed submissions and one-use home links. Additive: three new tables.
CREATE TABLE "ClinicFormTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "familyRef" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "titleAr" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL DEFAULT '',
    "bodyAr" TEXT NOT NULL DEFAULT '',
    "fieldsJson" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "digest" TEXT NOT NULL,
    "approvedById" TEXT,
    "legalReviewRef" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClinicFormTemplate_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ClinicFormSubmission" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "familyRef" TEXT NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "answersJson" JSONB NOT NULL,
    "changedFieldIds" JSONB NOT NULL DEFAULT '[]',
    "signedBy" TEXT NOT NULL,
    "signerName" TEXT NOT NULL,
    "signatureMethod" TEXT NOT NULL,
    "signatureDigest" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "recordedById" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicFormSubmission_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ClinicFormLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicFormLink_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClinicFormTemplate_tenantId_status_idx" ON "ClinicFormTemplate"("tenantId", "status");
CREATE UNIQUE INDEX "ClinicFormTemplate_tenantId_familyRef_version_key" ON "ClinicFormTemplate"("tenantId", "familyRef", "version");
CREATE INDEX "ClinicFormSubmission_tenantId_patientId_familyRef_submitted_idx" ON "ClinicFormSubmission"("tenantId", "patientId", "familyRef", "submittedAt");
CREATE UNIQUE INDEX "ClinicFormSubmission_tenantId_idempotencyKey_key" ON "ClinicFormSubmission"("tenantId", "idempotencyKey");
CREATE UNIQUE INDEX "ClinicFormLink_tokenHash_key" ON "ClinicFormLink"("tokenHash");
CREATE INDEX "ClinicFormLink_tenantId_patientId_idx" ON "ClinicFormLink"("tenantId", "patientId");
