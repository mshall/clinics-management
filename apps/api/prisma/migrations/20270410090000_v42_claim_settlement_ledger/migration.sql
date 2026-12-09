-- V4.2 Wave 1 item 8: versioned maker-checker proposals and an append-only claim settlement ledger. Additive only.
ALTER TYPE "ClaimRemittanceReceiptState" ADD VALUE IF NOT EXISTS 'REVERSED';

CREATE TABLE "ClaimRemittanceProposal" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "claimLineId" TEXT NOT NULL,
  "amountMinor" BIGINT NOT NULL,
  "currency" TEXT NOT NULL,
  "lineSnapshot" TEXT NOT NULL,
  "note" TEXT,
  "makerUserId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PROPOSED',
  "decidedByUserId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClaimRemittanceProposal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClaimRemittanceProposal_kind_check" CHECK ("kind" IN ('SETTLE','REVERSE')),
  CONSTRAINT "ClaimRemittanceProposal_status_check" CHECK ("status" IN ('PROPOSED','SUPERSEDED','APPROVED'))
);
CREATE UNIQUE INDEX "ClaimRemittanceProposal_receiptId_version_key" ON "ClaimRemittanceProposal"("receiptId", "version");
CREATE UNIQUE INDEX "ClaimRemittanceProposal_one_open" ON "ClaimRemittanceProposal"("receiptId") WHERE "status" = 'PROPOSED';
CREATE INDEX "ClaimRemittanceProposal_tenantId_status_idx" ON "ClaimRemittanceProposal"("tenantId", "status");

CREATE TABLE "ClaimSettlementEntry" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "claimLineId" TEXT NOT NULL,
  "payerCompanyId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "amountMinor" BIGINT NOT NULL,
  "kind" TEXT NOT NULL,
  "reversesEntryId" TEXT,
  "previousLineStatus" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClaimSettlementEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClaimSettlementEntry_sign_check" CHECK (
    ("kind" = 'APPLY' AND "amountMinor" >= 0 AND "reversesEntryId" IS NULL)
    OR ("kind" = 'REVERSAL' AND "amountMinor" <= 0 AND "reversesEntryId" IS NOT NULL))
);
CREATE UNIQUE INDEX "ClaimSettlementEntry_one_apply" ON "ClaimSettlementEntry"("receiptId") WHERE "kind" = 'APPLY';
CREATE UNIQUE INDEX "ClaimSettlementEntry_reversesEntryId_key" ON "ClaimSettlementEntry"("reversesEntryId");
CREATE INDEX "ClaimSettlementEntry_tenantId_claimLineId_idx" ON "ClaimSettlementEntry"("tenantId", "claimLineId");

-- Receipts already applied before this migration get their ledger entry (idempotent).
INSERT INTO "ClaimSettlementEntry" ("id","tenantId","receiptId","claimLineId","payerCompanyId","currency","amountMinor","kind","previousLineStatus","actorUserId","createdAt")
SELECT 'bf_' || r."id", r."tenantId", r."id", r."claimLineId", r."payerCompanyId", r."currency", r."amountMinor", 'APPLY', 'SUBMITTED', COALESCE(r."approvedByUserId", 'migration'), r."updatedAt"
FROM "ClaimRemittanceReceipt" r
WHERE r."state" = 'APPLIED' AND r."claimLineId" IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE FUNCTION claim_settlement_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ClaimSettlementEntry is append-only: write a compensating entry';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER claim_settlement_append_only_trg BEFORE UPDATE OR DELETE ON "ClaimSettlementEntry" FOR EACH ROW EXECUTE FUNCTION claim_settlement_append_only();

CREATE FUNCTION claim_proposal_immutable() RETURNS trigger AS $$
BEGIN
  IF (to_jsonb(NEW) - 'status' - 'decidedByUserId' - 'decidedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'decidedByUserId' - 'decidedAt')
     OR OLD."status" <> 'PROPOSED' THEN
    RAISE EXCEPTION 'ClaimRemittanceProposal is immutable: propose a new version';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER claim_proposal_immutable_trg BEFORE UPDATE ON "ClaimRemittanceProposal" FOR EACH ROW EXECUTE FUNCTION claim_proposal_immutable();
