-- FC-WC S06 (contracts 1.62.0 clinic.insurance_claims): eligibility answers and the pre-authorisation workflow for every clinic. Additive: two new tables;
-- existing payer, contract price, pre-authorisation and claim tables are unchanged.
CREATE TABLE "InsuranceEligibilityCheck" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "payerCompanyId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "coveragePercent" INTEGER,
    "copayMinor" INTEGER,
    "currency" TEXT NOT NULL,
    "validUntil" DATE,
    "recordJson" JSONB NOT NULL,
    "checkedById" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InsuranceEligibilityCheck_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InsuranceEligibilityCheck_tenantId_patientId_checkedAt_idx" ON "InsuranceEligibilityCheck"("tenantId", "patientId", "checkedAt");

CREATE TABLE "InsurancePreauthorisation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "payerCompanyId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "payerReference" TEXT,
    "validUntil" DATE,
    "currency" TEXT NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "approvedMinor" INTEGER,
    "recordJson" JSONB NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InsurancePreauthorisation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InsurancePreauthorisation_tenantId_idempotencyKey_key" ON "InsurancePreauthorisation"("tenantId", "idempotencyKey");
CREATE INDEX "InsurancePreauthorisation_tenantId_patientId_status_idx" ON "InsurancePreauthorisation"("tenantId", "patientId", "status");
