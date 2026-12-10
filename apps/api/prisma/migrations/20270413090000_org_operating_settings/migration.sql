-- Additive: one new table for each organisation's operating settings. No existing table or row changes.
-- An organisation with no row behaves exactly as before.
CREATE TABLE "OrgOperatingSettings" (
    "tenantId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "updatedByUserId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OrgOperatingSettings_pkey" PRIMARY KEY ("tenantId")
);
ALTER TABLE "OrgOperatingSettings" ADD CONSTRAINT "OrgOperatingSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
