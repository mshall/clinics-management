-- eRx settings (founder 30 Nov 2026): organisation-level prescription validity in days. Additive and nullable: null means "use the market setting, then the 14 day default". No data is touched.
ALTER TABLE "Tenant" ADD COLUMN "erxValidityDays" INTEGER;
