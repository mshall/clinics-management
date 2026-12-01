-- E21 Care Pathway: additive, used only while CARE_PATHWAY_ENABLED=true.
CREATE TABLE "CarePathway" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CarePathway_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "CarePathwayInstance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pathwayId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedBy" TEXT NOT NULL,
    "done" JSONB NOT NULL DEFAULT '{}',
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "CarePathwayInstance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CarePathway_tenantId_code_version_key" ON "CarePathway"("tenantId", "code", "version");
CREATE INDEX "CarePathway_tenantId_idx" ON "CarePathway"("tenantId");
CREATE INDEX "CarePathwayInstance_tenantId_patientId_idx" ON "CarePathwayInstance"("tenantId", "patientId");
CREATE INDEX "CarePathwayInstance_tenantId_status_idx" ON "CarePathwayInstance"("tenantId", "status");
ALTER TABLE "CarePathwayInstance" ADD CONSTRAINT "CarePathwayInstance_pathwayId_fkey" FOREIGN KEY ("pathwayId") REFERENCES "CarePathway"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
