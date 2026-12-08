-- Egypt SaaS launch: Plan marketing metadata (additive).
-- PlanPrice rows stay append-only; launch amounts are applied by ensurePlanCatalog (new versions only).

ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "highlight" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "quoteOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "descriptionEn" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "descriptionAr" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "includedBranches" INTEGER NOT NULL DEFAULT 1;
