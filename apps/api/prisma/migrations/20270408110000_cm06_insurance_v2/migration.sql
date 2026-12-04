-- CM06 (clinic.insurance_v2, launch-locked OFF): plans under a payer, plan prices, and a coded denial work queue over the existing rejected claim lines.
-- Additive: three new tables. PayerCompany, ContractServicePrice, ClaimBatch, ClaimLine and remittances are not changed. No backfill: a payer's default
-- plan is created the first time the plan registry is opened with the flag ON.
CREATE TABLE "PayerPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "payerCompanyId" TEXT NOT NULL,
    "planRef" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL DEFAULT '',
    "coverageBps" INTEGER NOT NULL,
    "copayMinor" INTEGER,
    "annualLimitMinor" INTEGER,
    "preauthRequired" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "excludedServices" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayerPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PayerPlan_payerCompanyId_planRef_key" ON "PayerPlan"("payerCompanyId", "planRef");
CREATE INDEX "PayerPlan_tenantId_idx" ON "PayerPlan"("tenantId");
ALTER TABLE "PayerPlan" ADD CONSTRAINT "PayerPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayerPlan" ADD CONSTRAINT "PayerPlan_payerCompanyId_fkey" FOREIGN KEY ("payerCompanyId") REFERENCES "PayerCompany"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PayerPlanServicePrice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "payerPlanId" TEXT NOT NULL,
    "catalogItemId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayerPlanServicePrice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PayerPlanServicePrice_payerPlanId_catalogItemId_idx" ON "PayerPlanServicePrice"("payerPlanId", "catalogItemId");
CREATE INDEX "PayerPlanServicePrice_tenantId_idx" ON "PayerPlanServicePrice"("tenantId");
ALTER TABLE "PayerPlanServicePrice" ADD CONSTRAINT "PayerPlanServicePrice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayerPlanServicePrice" ADD CONSTRAINT "PayerPlanServicePrice_payerPlanId_fkey" FOREIGN KEY ("payerPlanId") REFERENCES "PayerPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ClaimDenialWork" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "claimLineId" TEXT NOT NULL,
    "reasonCode" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assignedToUserId" TEXT,
    "updatedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClaimDenialWork_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ClaimDenialWork_claimLineId_key" ON "ClaimDenialWork"("claimLineId");
CREATE INDEX "ClaimDenialWork_tenantId_status_idx" ON "ClaimDenialWork"("tenantId", "status");
ALTER TABLE "ClaimDenialWork" ADD CONSTRAINT "ClaimDenialWork_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClaimDenialWork" ADD CONSTRAINT "ClaimDenialWork_claimLineId_fkey" FOREIGN KEY ("claimLineId") REFERENCES "ClaimLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
