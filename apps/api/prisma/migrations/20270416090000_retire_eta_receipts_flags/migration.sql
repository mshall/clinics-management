-- V5.1 Part 17 / ADR-011 (founder policy): Kiorly never submits to a tax authority for a provider.
-- The 2026-11 seed marked the legacy "eta_receipts" feature ON for the platform and for Egypt. No runtime code reads it (guard tests
-- no-tax-authority and fd02-no-eta-outbound), but an ON row in the control plane is misleading, so it is switched OFF.
-- Additive and reversible: rows and the legacy fiscal tables are kept for history; nothing is deleted.
UPDATE "FeatureFlag" SET "enabled" = false, "description" = 'Retired (ADR-011): Kiorly does not submit to a tax authority', "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'eta_receipts';
UPDATE "MarketFeatureFlag" SET "enabled" = false, "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'eta_receipts';
UPDATE "TenantFeatureFlag" SET "enabled" = false, "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'eta_receipts';
