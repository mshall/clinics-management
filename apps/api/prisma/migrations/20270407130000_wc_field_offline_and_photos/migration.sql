-- Staff app (wc-staff-app): offline replay safety on visit records and field photos (additive).
ALTER TABLE "VisitRecord" ADD COLUMN "rev" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lastWriteKey" TEXT,
ADD COLUMN "signKey" TEXT;

CREATE TABLE "VisitPhoto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "takenById" TEXT NOT NULL,
    "clientRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VisitPhoto_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VisitPhoto_clientRef_key" ON "VisitPhoto"("clientRef");
CREATE INDEX "VisitPhoto_tenantId_appointmentId_idx" ON "VisitPhoto"("tenantId", "appointmentId");
