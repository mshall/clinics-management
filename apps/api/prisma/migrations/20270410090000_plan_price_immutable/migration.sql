-- A published plan price is a historical snapshot: subscriptions point at the row. A new price is a new version; an old row may only be closed (validTo).
CREATE OR REPLACE FUNCTION plan_price_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."planId", NEW."marketId", NEW."currency", NEW."interval", NEW."unit", NEW."amount", NEW."includedClinicians", NEW."extraClinicianAmount", NEW."cohortKey", NEW."priceVersion", NEW."validFrom")
     IS DISTINCT FROM
     (OLD."planId", OLD."marketId", OLD."currency", OLD."interval", OLD."unit", OLD."amount", OLD."includedClinicians", OLD."extraClinicianAmount", OLD."cohortKey", OLD."priceVersion", OLD."validFrom") THEN
    RAISE EXCEPTION 'PLAN_PRICE_IMMUTABLE: publish a new price version instead';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "PlanPrice_immutable" ON "PlanPrice";
CREATE TRIGGER "PlanPrice_immutable" BEFORE UPDATE ON "PlanPrice" FOR EACH ROW EXECUTE FUNCTION plan_price_immutable();
