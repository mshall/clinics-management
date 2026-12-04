-- Nurse and Physio side of S05, S08, S19: additive.

-- CreateTable
CREATE TABLE "InstalmentPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "scheduleJson" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstalmentPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitFeedback" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "nps" INTEGER,
    "rating" INTEGER,
    "comment" TEXT,
    "lowScore" BOOLEAN NOT NULL DEFAULT false,
    "ticketState" TEXT,
    "ticketAckDue" TIMESTAMP(3),
    "ticketResolveDue" TIMESTAMP(3),
    "ticketHistory" JSONB NOT NULL DEFAULT '[]',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatientDataRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "dueOn" TEXT NOT NULL,
    "extended" BOOLEAN NOT NULL DEFAULT false,
    "requestJson" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PatientDataRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InstalmentPlan_invoiceId_key" ON "InstalmentPlan"("invoiceId");

-- CreateIndex
CREATE INDEX "InstalmentPlan_tenantId_status_idx" ON "InstalmentPlan"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VisitFeedback_appointmentId_key" ON "VisitFeedback"("appointmentId");

-- CreateIndex
CREATE INDEX "VisitFeedback_tenantId_ticketState_idx" ON "VisitFeedback"("tenantId", "ticketState");

-- CreateIndex
CREATE INDEX "PatientDataRequest_tenantId_state_idx" ON "PatientDataRequest"("tenantId", "state");
