-- Founder-approved safety fix (4 Dec 2026): a signed lab order or radiology referral snapshot is never deleted, directly or by cascade (patient, order,
-- referral or organisation deletion). Additive: one function and two BEFORE DELETE triggers next to the existing BEFORE UPDATE immutability triggers.
-- No bypass condition: only a session that a database superuser switches to replication mode (the staging sales-demo reset, guarded in code) skips it.
CREATE OR REPLACE FUNCTION prevent_signed_snapshot_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is immutable: a signed snapshot is never deleted', TG_TABLE_NAME USING ERRCODE = '23000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "LabOrderSnapshot_no_delete" BEFORE DELETE ON "LabOrderSnapshot" FOR EACH ROW EXECUTE FUNCTION prevent_signed_snapshot_delete();
CREATE TRIGGER "RadiologyReferralSnapshot_no_delete" BEFORE DELETE ON "RadiologyReferralSnapshot" FOR EACH ROW EXECUTE FUNCTION prevent_signed_snapshot_delete();
