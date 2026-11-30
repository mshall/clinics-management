-- eRx doctor notices (cancel, supersede, pharmacy chosen). Additive only: one new table.

-- CreateTable
CREATE TABLE "ErxNotice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "rxId" TEXT NOT NULL,
    "version" INTEGER,
    "kind" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "pharmacyName" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "ErxNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ErxNotice_tenantId_dedupeKey_key" ON "ErxNotice"("tenantId", "dedupeKey");

-- CreateIndex
CREATE INDEX "ErxNotice_tenantId_recipientUserId_readAt_idx" ON "ErxNotice"("tenantId", "recipientUserId", "readAt");

-- AddForeignKey
ALTER TABLE "ErxNotice" ADD CONSTRAINT "ErxNotice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
