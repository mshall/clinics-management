-- Wave 3 (clinic.onboarding_engine, launch-locked OFF): the engines 0.14.0 provider-onboarding record of each organisation (one per organisation),
-- with its revision for optimistic concurrency. Additive: one new table. Nothing is written while the flag is OFF.
CREATE TABLE "ProviderOnboardingRecord" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "recordJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProviderOnboardingRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderOnboardingRecord_tenantId_key" ON "ProviderOnboardingRecord"("tenantId");
CREATE UNIQUE INDEX "ProviderOnboardingRecord_applicationId_key" ON "ProviderOnboardingRecord"("applicationId");
ALTER TABLE "ProviderOnboardingRecord" ADD CONSTRAINT "ProviderOnboardingRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
