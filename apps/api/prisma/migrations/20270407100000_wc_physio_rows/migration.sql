-- Wave 2 world-class Physiotherapy rows (contracts 1.56.0): additive only.

-- AlterTable
ALTER TABLE "PhysioAssessment" ADD COLUMN     "bodyChartJson" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "PhysioOutcomeScore" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "planId" TEXT,
    "instrument" TEXT NOT NULL,
    "instrumentVersion" INTEGER NOT NULL,
    "answersJson" JSONB NOT NULL,
    "score" DECIMAL(6,1) NOT NULL,
    "band" TEXT NOT NULL,
    "completedBy" TEXT NOT NULL,
    "completedById" TEXT,
    "inviteId" TEXT,
    "scoredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhysioOutcomeScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhysioOutcomeInvite" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "planId" TEXT,
    "instrument" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhysioOutcomeInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExerciseLibraryItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "instructionsEn" TEXT NOT NULL,
    "instructionsAr" TEXT NOT NULL,
    "bodyRegion" TEXT NOT NULL,
    "defaultSets" INTEGER NOT NULL,
    "defaultReps" INTEGER NOT NULL,
    "defaultHoldSeconds" INTEGER,
    "mediaJson" JSONB NOT NULL DEFAULT '[]',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExerciseLibraryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HepAdherenceLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "exerciseRef" TEXT NOT NULL,
    "doneOn" DATE NOT NULL,
    "setsDone" INTEGER,
    "painDuring" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HepAdherenceLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "clinicianId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "feeAmount" DECIMAL(14,2),
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroupSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupSessionSeat" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "groupSessionId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "waitlistedAt" TIMESTAMP(3),
    "promotedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GroupSessionSeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhysioAuthorisation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "payerName" TEXT NOT NULL,
    "authRef" TEXT NOT NULL,
    "authorisedSessions" INTEGER NOT NULL,
    "validFrom" DATE,
    "validTo" DATE,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhysioAuthorisation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PhysioOutcomeScore_inviteId_key" ON "PhysioOutcomeScore"("inviteId");

-- CreateIndex
CREATE INDEX "PhysioOutcomeScore_tenantId_patientId_instrument_scoredAt_idx" ON "PhysioOutcomeScore"("tenantId", "patientId", "instrument", "scoredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PhysioOutcomeInvite_tokenHash_key" ON "PhysioOutcomeInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "PhysioOutcomeInvite_tenantId_patientId_idx" ON "PhysioOutcomeInvite"("tenantId", "patientId");

-- CreateIndex
CREATE INDEX "ExerciseLibraryItem_tenantId_active_bodyRegion_idx" ON "ExerciseLibraryItem"("tenantId", "active", "bodyRegion");

-- CreateIndex
CREATE INDEX "HepAdherenceLog_tenantId_planId_doneOn_idx" ON "HepAdherenceLog"("tenantId", "planId", "doneOn");

-- CreateIndex
CREATE UNIQUE INDEX "HepAdherenceLog_planId_exerciseRef_doneOn_key" ON "HepAdherenceLog"("planId", "exerciseRef", "doneOn");

-- CreateIndex
CREATE INDEX "GroupSession_tenantId_startsAt_idx" ON "GroupSession"("tenantId", "startsAt");

-- CreateIndex
CREATE INDEX "GroupSessionSeat_tenantId_patientId_idx" ON "GroupSessionSeat"("tenantId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "GroupSessionSeat_groupSessionId_patientId_key" ON "GroupSessionSeat"("groupSessionId", "patientId");

-- CreateIndex
CREATE INDEX "PhysioAuthorisation_tenantId_planId_status_idx" ON "PhysioAuthorisation"("tenantId", "planId", "status");

-- AddForeignKey
ALTER TABLE "GroupSessionSeat" ADD CONSTRAINT "GroupSessionSeat_groupSessionId_fkey" FOREIGN KEY ("groupSessionId") REFERENCES "GroupSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
