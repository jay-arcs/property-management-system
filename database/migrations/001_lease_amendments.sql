-- Run as postgres (the schema owner) on your database:
--   psql -U postgres -d property_mgmt -f database/migrations/001_lease_amendments.sql
--
-- Purpose: approved leases stay locked. The ONLY way to change an approved lease's end date or rent is
-- apply_lease_amendment(), a SECURITY DEFINER function that requires a separate approver.
-- The application login (pms_app) cannot change those columns directly.

CREATE OR REPLACE FUNCTION protect_leases() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Leases cannot be deleted; terminate instead (lease %)', OLD.lease_id;
  END IF;
  IF OLD.approved_at IS NOT NULL THEN
     -- Identity / signed terms are always locked
     IF (NEW.tenant_id, NEW.unit_id, NEW.start_date, NEW.deposit, NEW.rent_due_day,
         NEW.approved_by, NEW.approved_at, NEW.prepared_by)
        IS DISTINCT FROM
        (OLD.tenant_id, OLD.unit_id, OLD.start_date, OLD.deposit, OLD.rent_due_day,
         OLD.approved_by, OLD.approved_at, OLD.prepared_by) THEN
        RAISE EXCEPTION 'Approved lease % is locked; use the amendment/termination workflow', OLD.lease_id;
     END IF;
     IF NEW.status NOT IN ('Active','Expired','Terminated') THEN
        RAISE EXCEPTION 'Approved lease % cannot return to draft/pending', OLD.lease_id;
     END IF;
     IF OLD.status IN ('Expired','Terminated') AND NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'Lease % is already closed (%)', OLD.lease_id, OLD.status;
     END IF;
     -- end date / rent may only change through the definer function (runs as the schema owner)
     IF (NEW.end_date, NEW.monthly_rent) IS DISTINCT FROM (OLD.end_date, OLD.monthly_rent)
        AND current_user = 'pms_app' THEN
        RAISE EXCEPTION 'Approved lease % can only be changed through an approved amendment', OLD.lease_id;
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION apply_lease_amendment(p_amendment_id BIGINT, p_approver BIGINT)
RETURNS VOID AS $$
DECLARE a lease_amendments%ROWTYPE; l leases%ROWTYPE;
BEGIN
  SELECT * INTO a FROM lease_amendments WHERE amendment_id = p_amendment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Amendment not found'; END IF;
  IF a.approved_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was already approved'; END IF;
  IF a.requested_by = p_approver THEN
     RAISE EXCEPTION 'An amendment must be approved by someone other than the person who requested it';
  END IF;
  SELECT * INTO l FROM leases WHERE lease_id = a.lease_id FOR UPDATE;
  IF l.status <> 'Active' THEN RAISE EXCEPTION 'Only active leases can be amended'; END IF;
  IF COALESCE(a.new_end_date, l.end_date) <= l.start_date THEN
     RAISE EXCEPTION 'Amended end date must be after the lease start date';
  END IF;
  UPDATE leases SET end_date = COALESCE(a.new_end_date, end_date),
                    monthly_rent = COALESCE(a.new_monthly_rent, monthly_rent)
   WHERE lease_id = a.lease_id;
  UPDATE lease_amendments SET approved_by = p_approver, approved_at = now() WHERE amendment_id = p_amendment_id;
END; $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION apply_lease_amendment(BIGINT, BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_lease_amendment(BIGINT, BIGINT) TO pms_app;
