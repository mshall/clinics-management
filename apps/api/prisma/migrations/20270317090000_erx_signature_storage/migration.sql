-- eRx signature storage (ADR-066, backlog P1-5 follow-up). Additive only: two new tables, nothing altered or dropped, no backfill (existing snapshots stay level L1 "legacy").

-- CreateTable
CREATE TABLE "PrescriptionSignature" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "rxId" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "digestSha256" TEXT NOT NULL,
    "contentSha256" TEXT,
    "kid" TEXT NOT NULL,
    "alg" TEXT NOT NULL DEFAULT 'ES256',
    "signerKind" TEXT NOT NULL,
    "trustLevel" TEXT NOT NULL,
    "jwsDetached" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL,
    "retainUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrescriptionSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ErxSigningKey" (
    "id" TEXT NOT NULL,
    "kid" TEXT NOT NULL,
    "signerKind" TEXT NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "ErxSigningKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PrescriptionSignature_snapshotId_key" ON "PrescriptionSignature"("snapshotId");

-- CreateIndex
CREATE INDEX "PrescriptionSignature_tenantId_encounterId_idx" ON "PrescriptionSignature"("tenantId", "encounterId");

-- CreateIndex
CREATE INDEX "PrescriptionSignature_kid_idx" ON "PrescriptionSignature"("kid");

-- CreateIndex
CREATE UNIQUE INDEX "ErxSigningKey_kid_key" ON "ErxSigningKey"("kid");

-- AddForeignKey
ALTER TABLE "PrescriptionSignature" ADD CONSTRAINT "PrescriptionSignature_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrescriptionSignature" ADD CONSTRAINT "PrescriptionSignature_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "PrescriptionSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
