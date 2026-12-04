-- CM05 (founder-approved Clinic modification; record integrity, ADR-025, no flag): every sign and re-sign of a visit note writes an immutable snapshot
-- (canonical JSON + SHA-256, chained to the previous version). Additive: one new table and one BEFORE UPDATE trigger; no change to Encounter.
-- Existing signed notes get v1 (CAPTURED_AT_MIGRATION) from the one-off script `npm run notes:backfill` (reads the encounters, writes only this table).
CREATE TABLE "EncounterNoteSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "previousSnapshotId" TEXT,
    "provenance" TEXT NOT NULL,
    "canonicalJson" TEXT NOT NULL,
    "digestSha256" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL,
    "signedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EncounterNoteSnapshot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EncounterNoteSnapshot_encounterId_version_key" ON "EncounterNoteSnapshot"("encounterId", "version");
CREATE INDEX "EncounterNoteSnapshot_tenantId_idx" ON "EncounterNoteSnapshot"("tenantId");
ALTER TABLE "EncounterNoteSnapshot" ADD CONSTRAINT "EncounterNoteSnapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EncounterNoteSnapshot" ADD CONSTRAINT "EncounterNoteSnapshot_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "Encounter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EncounterNoteSnapshot" ADD CONSTRAINT "EncounterNoteSnapshot_previousSnapshotId_fkey" FOREIGN KEY ("previousSnapshotId") REFERENCES "EncounterNoteSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The signed content can never change. Only previousSnapshotId may move (to NULL, when a cascade removes the whole chain).
CREATE OR REPLACE FUNCTION prevent_note_snapshot_content_update() RETURNS trigger AS $$
BEGIN
  IF NEW."canonicalJson" IS DISTINCT FROM OLD."canonicalJson"
     OR NEW."digestSha256" IS DISTINCT FROM OLD."digestSha256"
     OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."encounterId" IS DISTINCT FROM OLD."encounterId"
     OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
     OR NEW."provenance" IS DISTINCT FROM OLD."provenance"
     OR NEW."signedAt" IS DISTINCT FROM OLD."signedAt"
     OR NEW."signedByUserId" IS DISTINCT FROM OLD."signedByUserId" THEN
    RAISE EXCEPTION 'EncounterNoteSnapshot content is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "EncounterNoteSnapshot_immutable" BEFORE UPDATE ON "EncounterNoteSnapshot" FOR EACH ROW EXECUTE FUNCTION prevent_note_snapshot_content_update();
