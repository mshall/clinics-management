-- CM04 (clinic.patient_profile_v2, launch-locked OFF): optional patient address, emergency contact, preferred language and channel, and insurance
-- memberships. Additive only: two new tables, no change to Patient, no backfill.
CREATE TABLE "PatientProfileDetails" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "addressCiphertext" TEXT,
    "emergencyContactCiphertext" TEXT,
    "preferredLanguage" TEXT,
    "preferredChannel" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PatientProfileDetails_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PatientProfileDetails_patientId_key" ON "PatientProfileDetails"("patientId");
CREATE INDEX "PatientProfileDetails_tenantId_idx" ON "PatientProfileDetails"("tenantId");
ALTER TABLE "PatientProfileDetails" ADD CONSTRAINT "PatientProfileDetails_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PatientProfileDetails" ADD CONSTRAINT "PatientProfileDetails_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PatientInsuranceMembership" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "payerCompanyId" TEXT NOT NULL,
    "planRef" TEXT,
    "memberNumber" TEXT NOT NULL,
    "validFrom" DATE,
    "validUntil" DATE,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PatientInsuranceMembership_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PatientInsuranceMembership_tenantId_patientId_active_idx" ON "PatientInsuranceMembership"("tenantId", "patientId", "active");
ALTER TABLE "PatientInsuranceMembership" ADD CONSTRAINT "PatientInsuranceMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PatientInsuranceMembership" ADD CONSTRAINT "PatientInsuranceMembership_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PatientInsuranceMembership" ADD CONSTRAINT "PatientInsuranceMembership_payerCompanyId_fkey" FOREIGN KEY ("payerCompanyId") REFERENCES "PayerCompany"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
