-- Wave 3 (clinic.onboarding_engine, OFF): the Kiorex saved application this organisation's onboarding record is mirrored to (OB-09), and the
-- server-side activation gates Kiorex last returned (OB-11). Additive: four nullable columns.
ALTER TABLE "ProviderOnboardingRecord" ADD COLUMN "platformApplicationId" TEXT;
ALTER TABLE "ProviderOnboardingRecord" ADD COLUMN "platformGatesJson" JSONB;
ALTER TABLE "ProviderOnboardingRecord" ADD COLUMN "platformSyncedAt" TIMESTAMP(3);
ALTER TABLE "ProviderOnboardingRecord" ADD COLUMN "platformSyncError" TEXT;
