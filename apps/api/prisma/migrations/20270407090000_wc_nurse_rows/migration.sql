-- Wave 2 world-class Nurse rows (contracts 1.56.0): additive only.

-- AlterTable
ALTER TABLE "ClinicalIncident" ADD COLUMN     "actionsJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "appointmentId" TEXT,
ADD COLUMN     "category" TEXT,
ADD COLUMN     "clientRef" TEXT,
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "harm" TEXT,
ADD COLUMN     "immediateAction" TEXT,
ADD COLUMN     "occurredAt" TIMESTAMP(3),
ADD COLUMN     "patientId" TEXT,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewStartedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT;

-- CreateTable
CREATE TABLE "ClinicalInstrumentLicence" (
    "instrument" TEXT NOT NULL,
    "clearedById" TEXT NOT NULL,
    "clearedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidenceRef" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "ClinicalInstrumentLicence_pkey" PRIMARY KEY ("instrument")
);

-- CreateTable
CREATE TABLE "NursingAssessment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "appointmentId" TEXT,
    "instrument" TEXT NOT NULL,
    "instrumentVersion" INTEGER NOT NULL,
    "answersJson" JSONB NOT NULL,
    "score" DECIMAL(6,1) NOT NULL,
    "band" TEXT NOT NULL,
    "triggersJson" JSONB NOT NULL DEFAULT '[]',
    "critical" BOOLEAN NOT NULL DEFAULT false,
    "escalationAction" TEXT,
    "escalationNote" TEXT,
    "escalatedAt" TIMESTAMP(3),
    "assessedById" TEXT NOT NULL,
    "assessedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientRef" TEXT,

    CONSTRAINT "NursingAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NursingCareTask" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "titleAr" TEXT NOT NULL,
    "frequencyEn" TEXT,
    "frequencyAr" TEXT,
    "source" TEXT NOT NULL,
    "sourceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,

    CONSTRAINT "NursingCareTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wound" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "side" TEXT,
    "kind" TEXT NOT NULL,
    "stage" TEXT,
    "onsetOn" DATE,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "healedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WoundMeasurement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "woundId" TEXT NOT NULL,
    "appointmentId" TEXT,
    "lengthMm" INTEGER NOT NULL,
    "widthMm" INTEGER NOT NULL,
    "depthMm" INTEGER,
    "areaMm2" INTEGER NOT NULL,
    "exudate" TEXT NOT NULL,
    "tissueJson" JSONB NOT NULL DEFAULT '{}',
    "infectionSigns" BOOLEAN NOT NULL DEFAULT false,
    "painScore" INTEGER,
    "note" TEXT,
    "photosJson" JSONB NOT NULL DEFAULT '[]',
    "measuredById" TEXT NOT NULL,
    "measuredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientRef" TEXT,

    CONSTRAINT "WoundMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitRecordAmendment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "visitRecordId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "changesJson" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitRecordAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitVerification" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "nurseId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "startLat" DOUBLE PRECISION,
    "startLng" DOUBLE PRECISION,
    "endedAt" TIMESTAMP(3),
    "endLat" DOUBLE PRECISION,
    "endLng" DOUBLE PRECISION,
    "method" TEXT,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "confirmedByRole" TEXT,
    "confirmerName" TEXT,
    "signatureKey" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "declineReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftOffer" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "durationHours" INTEGER NOT NULL,
    "zone" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "offeredById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedByNurseId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "shiftBookingId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShiftOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcedureChecklistRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "appointmentId" TEXT,
    "template" TEXT NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "itemsJson" JSONB NOT NULL,
    "detailsJson" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "nextDueOn" DATE,
    "performedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "clientRef" TEXT,

    CONSTRAINT "ProcedureChecklistRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NursingAssessment_clientRef_key" ON "NursingAssessment"("clientRef");

-- CreateIndex
CREATE INDEX "NursingAssessment_tenantId_patientId_instrument_assessedAt_idx" ON "NursingAssessment"("tenantId", "patientId", "instrument", "assessedAt");

-- CreateIndex
CREATE INDEX "NursingAssessment_tenantId_appointmentId_idx" ON "NursingAssessment"("tenantId", "appointmentId");

-- CreateIndex
CREATE INDEX "NursingCareTask_tenantId_patientId_status_idx" ON "NursingCareTask"("tenantId", "patientId", "status");

-- CreateIndex
CREATE INDEX "NursingCareTask_tenantId_patientId_code_idx" ON "NursingCareTask"("tenantId", "patientId", "code");

-- CreateIndex
CREATE INDEX "Wound_tenantId_patientId_status_idx" ON "Wound"("tenantId", "patientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WoundMeasurement_clientRef_key" ON "WoundMeasurement"("clientRef");

-- CreateIndex
CREATE INDEX "WoundMeasurement_tenantId_woundId_measuredAt_idx" ON "WoundMeasurement"("tenantId", "woundId", "measuredAt");

-- CreateIndex
CREATE INDEX "VisitRecordAmendment_tenantId_visitRecordId_idx" ON "VisitRecordAmendment"("tenantId", "visitRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "VisitRecordAmendment_visitRecordId_version_key" ON "VisitRecordAmendment"("visitRecordId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "VisitVerification_appointmentId_key" ON "VisitVerification"("appointmentId");

-- CreateIndex
CREATE INDEX "VisitVerification_tenantId_nurseId_idx" ON "VisitVerification"("tenantId", "nurseId");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftOffer_shiftBookingId_key" ON "ShiftOffer"("shiftBookingId");

-- CreateIndex
CREATE INDEX "ShiftOffer_tenantId_status_startsAt_idx" ON "ShiftOffer"("tenantId", "status", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProcedureChecklistRun_clientRef_key" ON "ProcedureChecklistRun"("clientRef");

-- CreateIndex
CREATE INDEX "ProcedureChecklistRun_tenantId_patientId_template_idx" ON "ProcedureChecklistRun"("tenantId", "patientId", "template");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicalIncident_clientRef_key" ON "ClinicalIncident"("clientRef");

-- AddForeignKey
ALTER TABLE "WoundMeasurement" ADD CONSTRAINT "WoundMeasurement_woundId_fkey" FOREIGN KEY ("woundId") REFERENCES "Wound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
