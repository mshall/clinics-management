-- Nurse and Physio side of S10, S11, S21: additive.

-- CreateTable
CREATE TABLE "StockItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "tracksLots" BOOLEAN NOT NULL DEFAULT true,
    "tracksExpiry" BOOLEAN NOT NULL DEFAULT true,
    "min" INTEGER NOT NULL DEFAULT 0,
    "max" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockLot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "locationRef" TEXT NOT NULL,
    "lotNo" TEXT,
    "expiresOn" TEXT,
    "state" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "lotId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "locationRef" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "byRef" TEXT NOT NULL,
    "reason" TEXT,
    "procedureRef" TEXT,
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "serialNo" TEXT,
    "serviceIntervalDays" INTEGER,
    "nextServiceOn" DATE,
    "status" TEXT NOT NULL DEFAULT 'IN_SERVICE',
    "downSince" TIMESTAMP(3),
    "logJson" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferrerLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferrerLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockItem_tenantId_sku_key" ON "StockItem"("tenantId", "sku");

-- CreateIndex
CREATE INDEX "StockLot_tenantId_sku_idx" ON "StockLot"("tenantId", "sku");

-- CreateIndex
CREATE INDEX "StockMovement_tenantId_sku_idx" ON "StockMovement"("tenantId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "StockMovement_tenantId_idempotencyKey_lotId_key" ON "StockMovement"("tenantId", "idempotencyKey", "lotId");

-- CreateIndex
CREATE INDEX "Equipment_tenantId_status_idx" ON "Equipment"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ReferrerLink_tokenHash_key" ON "ReferrerLink"("tokenHash");

-- CreateIndex
CREATE INDEX "ReferrerLink_tenantId_referralId_idx" ON "ReferrerLink"("tenantId", "referralId");
