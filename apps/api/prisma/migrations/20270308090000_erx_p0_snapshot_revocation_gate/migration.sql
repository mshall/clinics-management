-- ERX P0 (clinic): immutable Rx snapshot, real token revocation, prescriber-verification gate setting.
-- Backward compatible: all new columns are nullable or defaulted; the gate is OFF for every organisation that exists today.

CREATE TYPE "ErxPrescriberGate" AS ENUM ('OFF', 'WARN', 'ENFORCE');
CREATE TYPE "RxSnapshotProvenance" AS ENUM ('SIGNED_AT_ISSUE', 'UNSIGNED_LEGACY');
CREATE TYPE "RxSnapshotStatus" AS ENUM ('ISSUED', 'SUPERSEDED', 'CANCELLED');

ALTER TABLE "Tenant" ADD COLUMN "erxRequireVerifiedPrescriber" "ErxPrescriberGate" NOT NULL DEFAULT 'OFF';

CREATE TABLE "PrescriptionSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "previousSnapshotId" TEXT,
    "provenance" "RxSnapshotProvenance" NOT NULL DEFAULT 'SIGNED_AT_ISSUE',
    "canonicalJson" TEXT NOT NULL,
    "digestSha256" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "issuedByUserId" TEXT,
    "prescriberVerification" TEXT,
    "status" "RxSnapshotStatus" NOT NULL DEFAULT 'ISSUED',
    "supersededAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PrescriptionSnapshot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PrescriptionSnapshot_encounterId_version_key" ON "PrescriptionSnapshot"("encounterId", "version");
CREATE INDEX "PrescriptionSnapshot_tenantId_idx" ON "PrescriptionSnapshot"("tenantId");
ALTER TABLE "PrescriptionSnapshot" ADD CONSTRAINT "PrescriptionSnapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrescriptionSnapshot" ADD CONSTRAINT "PrescriptionSnapshot_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "Encounter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrescriptionSnapshot" ADD CONSTRAINT "PrescriptionSnapshot_previousSnapshotId_fkey" FOREIGN KEY ("previousSnapshotId") REFERENCES "PrescriptionSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The issued content can never change; only status / supersede / cancel columns move.
CREATE OR REPLACE FUNCTION prevent_rx_snapshot_content_update() RETURNS trigger AS $$
BEGIN
  IF NEW."canonicalJson" IS DISTINCT FROM OLD."canonicalJson"
     OR NEW."digestSha256" IS DISTINCT FROM OLD."digestSha256"
     OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."encounterId" IS DISTINCT FROM OLD."encounterId"
     OR NEW."provenance" IS DISTINCT FROM OLD."provenance"
     OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt" THEN
    RAISE EXCEPTION 'PrescriptionSnapshot content is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PrescriptionSnapshot_immutable" BEFORE UPDATE ON "PrescriptionSnapshot" FOR EACH ROW EXECUTE FUNCTION prevent_rx_snapshot_content_update();

ALTER TABLE "PrescriptionVerificationToken" ADD COLUMN "revokeReason" TEXT;
ALTER TABLE "PrescriptionVerificationToken" ADD COLUMN "snapshotId" TEXT;
CREATE INDEX "PrescriptionVerificationToken_snapshotId_idx" ON "PrescriptionVerificationToken"("snapshotId");
ALTER TABLE "PrescriptionVerificationToken" ADD CONSTRAINT "PrescriptionVerificationToken_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "PrescriptionSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Tokens minted before snapshots existed whose visit was amended afterwards showed the NEW content under the old QR: revoke them now.
UPDATE "PrescriptionVerificationToken" t
   SET "revokedAt" = CURRENT_TIMESTAMP, "revokeReason" = 'SUPERSEDED'
 WHERE t."revokedAt" IS NULL
   AND EXISTS (SELECT 1 FROM "EncounterAmendment" a WHERE a."encounterId" = t."encounterId" AND a."amendedAt" > t."createdAt");
