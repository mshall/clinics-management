-- FC-WC S08 (contracts 1.63.0): answers from the shared Kiorex survey page are stored with their source and Kiorex response id. Additive: existing rows keep source STAFF.
ALTER TABLE "VisitFeedback" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'STAFF';
ALTER TABLE "VisitFeedback" ADD COLUMN "responseId" TEXT;
ALTER TABLE "VisitFeedback" ADD COLUMN "answeredAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "VisitFeedback_responseId_key" ON "VisitFeedback"("responseId");
