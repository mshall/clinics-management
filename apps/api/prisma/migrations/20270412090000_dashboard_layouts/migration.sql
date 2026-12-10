-- Additive: one new table for each person's dashboard arrangement. No existing table or row changes.
CREATE TABLE "DashboardLayout" (
    "userId" TEXT NOT NULL,
    "dashboardId" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DashboardLayout_pkey" PRIMARY KEY ("userId", "dashboardId", "context")
);
ALTER TABLE "DashboardLayout" ADD CONSTRAINT "DashboardLayout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
