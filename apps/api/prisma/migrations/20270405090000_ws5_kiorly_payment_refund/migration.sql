-- WS5 (additive): refunds of Kiorly SaaS payments through Kiorly Pay (maker-checker, settled by signed callback).
CREATE TABLE "KiorlyPaymentRefund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requestedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "providerRef" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "failureNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KiorlyPaymentRefund_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "KiorlyPaymentRefund_amount_positive" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "KiorlyPaymentRefund_providerRef_key" ON "KiorlyPaymentRefund"("providerRef");
CREATE UNIQUE INDEX "KiorlyPaymentRefund_idempotencyKey_key" ON "KiorlyPaymentRefund"("idempotencyKey");
CREATE INDEX "KiorlyPaymentRefund_paymentId_status_idx" ON "KiorlyPaymentRefund"("paymentId", "status");
CREATE INDEX "KiorlyPaymentRefund_status_createdAt_idx" ON "KiorlyPaymentRefund"("status", "createdAt");
