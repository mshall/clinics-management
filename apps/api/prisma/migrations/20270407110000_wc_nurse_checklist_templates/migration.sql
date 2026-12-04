-- Wave 2 N08: agency-authored procedure checklist templates (additive).

-- CreateTable
CREATE TABLE "NurseChecklistTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "procedure" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "titleAr" TEXT NOT NULL,
    "itemsJson" JSONB NOT NULL,
    "detailFieldsJson" JSONB NOT NULL DEFAULT '[]',
    "nextDueDays" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "copiedFrom" TEXT,
    "createdById" TEXT NOT NULL,
    "publishedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NurseChecklistTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NurseChecklistTemplate_tenantId_status_procedure_idx" ON "NurseChecklistTemplate"("tenantId", "status", "procedure");
