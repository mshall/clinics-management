-- ERX P0-5 (clinic): optional quantity, unit and refills entered by the doctor. Nullable, no backfill (existing lines stay UNSPECIFIED).
ALTER TABLE "EncounterMedication" ADD COLUMN "quantity" INTEGER;
ALTER TABLE "EncounterMedication" ADD COLUMN "quantityUnit" TEXT;
ALTER TABLE "EncounterMedication" ADD COLUMN "refills" INTEGER;
