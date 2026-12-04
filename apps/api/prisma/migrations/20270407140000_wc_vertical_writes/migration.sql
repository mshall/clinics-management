-- /vertical/v1 writes for Nurse and Physio (S01, S03, S16): additive.

-- CreateTable
CREATE TABLE "VerticalHold" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "holdRef" TEXT NOT NULL,
    "slotHoldId" TEXT,
    "product" TEXT NOT NULL,
    "serviceRef" TEXT NOT NULL,
    "clinicianId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "patientRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "bookingRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerticalHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerticalFormSubmission" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "templateRef" TEXT NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "patientId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "answersSha256" TEXT NOT NULL,
    "scoreId" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerticalFormSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerticalPlanAcceptance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planRef" TEXT NOT NULL,
    "planVersion" INTEGER NOT NULL,
    "estimateSha256" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerticalPlanAcceptance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VerticalHold_holdRef_key" ON "VerticalHold"("holdRef");

-- CreateIndex
CREATE INDEX "VerticalHold_tenantId_status_idx" ON "VerticalHold"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VerticalFormSubmission_submissionId_key" ON "VerticalFormSubmission"("submissionId");

-- CreateIndex
CREATE INDEX "VerticalFormSubmission_tenantId_patientId_idx" ON "VerticalFormSubmission"("tenantId", "patientId");

-- CreateIndex
CREATE INDEX "VerticalPlanAcceptance_tenantId_patientId_idx" ON "VerticalPlanAcceptance"("tenantId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "VerticalPlanAcceptance_planRef_planVersion_key" ON "VerticalPlanAcceptance"("planRef", "planVersion");
