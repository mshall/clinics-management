-- Kiorly Pay WS5 (additive): a pay link may be backed by a Kiorly Pay payment intent. Nullable column + unique index; nothing existing changes.
ALTER TABLE "ClinicPayLink" ADD COLUMN "kiorlyPayIntentId" TEXT;
CREATE UNIQUE INDEX "ClinicPayLink_kiorlyPayIntentId_key" ON "ClinicPayLink"("kiorlyPayIntentId");
