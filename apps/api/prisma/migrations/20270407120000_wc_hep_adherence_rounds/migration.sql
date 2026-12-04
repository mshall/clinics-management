-- contracts 1.57.0 adherence from Kiorex: rounds per day and the tick reference (additive).
ALTER TABLE "HepAdherenceLog" ADD COLUMN "rounds" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "tickRef" TEXT;
