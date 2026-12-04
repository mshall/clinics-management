-- Visit plans (additive): one visit, 1-3 weeks, monthly subscription or a number of sessions, chosen from the clinician's availability.
ALTER TABLE "CarePlan" ADD COLUMN "planKind" TEXT;
ALTER TABLE "CarePlan" ADD COLUMN "planSpecJson" JSONB;
ALTER TABLE "CarePlan" ADD COLUMN "serviceLocation" TEXT;
ALTER TABLE "CarePlan" ADD COLUMN "periodStart" DATE;
ALTER TABLE "CarePlan" ADD COLUMN "periodEnd" DATE;
ALTER TABLE "CarePlan" ADD COLUMN "autoRenew" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CarePlan" ADD COLUMN "renewalNote" TEXT;
CREATE INDEX "CarePlan_autoRenew_periodEnd_idx" ON "CarePlan"("autoRenew", "periodEnd");
ALTER TABLE "CarePlan" ADD COLUMN "visitAddressCiphertext" TEXT;
ALTER TABLE "CarePlanRequest" ADD COLUMN "planSpecJson" JSONB;
ALTER TABLE "CarePlanRequest" ADD COLUMN "selectedStartsJson" JSONB;
