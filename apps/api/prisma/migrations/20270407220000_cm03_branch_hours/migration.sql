-- CM03 (founder-approved Clinic modification, flag clinic.branch_hours_v2 OFF): per-weekday branch hours and a dated exception calendar. Additive: two new
-- tables; Clinic.openingTime/closingTime and the clinician availability templates are unchanged.
CREATE TABLE "ClinicOpeningHours" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "opensAt" TEXT NOT NULL,
    "closesAt" TEXT NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClinicOpeningHours_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ClinicOpeningHours_clinicId_weekday_key" ON "ClinicOpeningHours"("clinicId", "weekday");
CREATE INDEX "ClinicOpeningHours_tenantId_idx" ON "ClinicOpeningHours"("tenantId");

CREATE TABLE "ClinicCalendarException" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "opensAt" TEXT,
    "closesAt" TEXT,
    "label" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClinicCalendarException_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClinicCalendarException_tenantId_clinicId_startDate_idx" ON "ClinicCalendarException"("tenantId", "clinicId", "startDate");
