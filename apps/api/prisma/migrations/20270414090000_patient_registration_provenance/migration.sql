-- Additive: which registration path and policy version created a chart. Existing rows stay NULL (not recorded).
ALTER TABLE "Patient" ADD COLUMN "registrationSource" TEXT;
ALTER TABLE "Patient" ADD COLUMN "registrationPolicyVersion" TEXT;
