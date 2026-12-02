-- G-P0-01: lab report corrections reach the ordering Clinic. Additive only: a new enum value and two nullable columns.
ALTER TYPE "LabResultImportStatus" ADD VALUE IF NOT EXISTS 'SUPERSEDED';
ALTER TABLE "LabResultImport" ADD COLUMN IF NOT EXISTS "supersededAt" TIMESTAMP(3);
ALTER TABLE "LabResultImport" ADD COLUMN IF NOT EXISTS "supersededByVersion" INTEGER;
