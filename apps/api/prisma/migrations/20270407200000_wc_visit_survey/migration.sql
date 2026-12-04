-- FC-WC S08 (contracts 1.63.0): one opaque survey per finished visit for the Kiorex survey link (the link carries no patient or visit id). Additive: one new table.
CREATE TABLE "VisitSurvey" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invitedAt" TIMESTAMP(3),
    "responseId" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VisitSurvey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VisitSurvey_appointmentId_key" ON "VisitSurvey"("appointmentId");
CREATE INDEX "VisitSurvey_tenantId_state_idx" ON "VisitSurvey"("tenantId", "state");
