-- Additive: optional direct cost of delivering a service once (consumables and the like). NULL means unknown, never zero.
ALTER TABLE "ServiceCatalogItem" ADD COLUMN "directCost" DECIMAL(14,2);
ALTER TABLE "ServiceCatalogItem" ADD COLUMN "directCostCurrency" TEXT;
