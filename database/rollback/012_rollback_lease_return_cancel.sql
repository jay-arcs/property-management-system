-- Rollback of 012 (P5). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction.
-- Refuses to run if any lease or amendment already uses the new statuses, so nothing is lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM leases WHERE status = 'Cancelled') THEN
    RAISE EXCEPTION 'Cancelled leases exist. Rolling back would lose them. Nothing was changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM lease_amendments WHERE rejected_at IS NOT NULL OR cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Rejected or cancelled amendments exist. Rolling back would lose them. Nothing was changed.';
  END IF;
END $$;

-- Amendments: the migration 001 function and no new columns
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

DROP TRIGGER IF EXISTS trg_protect_lease_amendments ON lease_amendments;
DROP FUNCTION IF EXISTS protect_lease_amendments();
ALTER TABLE lease_amendments DROP CONSTRAINT IF EXISTS chk_amend_decision;
ALTER TABLE lease_amendments DROP COLUMN IF EXISTS decision_reason;
ALTER TABLE lease_amendments DROP COLUMN IF EXISTS cancelled_by;
ALTER TABLE lease_amendments DROP COLUMN IF EXISTS cancelled_at;
ALTER TABLE lease_amendments DROP COLUMN IF EXISTS rejected_by;
ALTER TABLE lease_amendments DROP COLUMN IF EXISTS rejected_at;

-- Applications: the migration 010 functions
CREATE OR REPLACE FUNCTION protect_applications() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Rental applications cannot be deleted; withdraw, reject or cancel them instead';
  END IF;
  IF (NEW.applicant_user_id, NEW.unit_id, NEW.submitted_at) IS DISTINCT FROM (OLD.applicant_user_id, OLD.unit_id, OLD.submitted_at) THEN
     RAISE EXCEPTION 'The applicant, unit and submission date of an application cannot be changed';
  END IF;
  IF OLD.status IN ('Rejected','Withdrawn','Cancelled') THEN
     RAISE EXCEPTION 'This application is % and can no longer be changed', lower(OLD.status);
  END IF;
  IF NEW.status = 'Cancelled' AND OLD.status <> 'Approved' THEN
     RAISE EXCEPTION 'Only approved applications can be cancelled';
  END IF;
  IF OLD.status = 'Approved' THEN
     IF NEW.status NOT IN ('Approved','Cancelled') THEN
        RAISE EXCEPTION 'An approved application can only be cancelled';
     END IF;
     IF (NEW.desired_start_date, NEW.occupants, NEW.remarks, NEW.decided_by, NEW.decided_at, NEW.decision_notes)
        IS DISTINCT FROM (OLD.desired_start_date, OLD.occupants, OLD.remarks, OLD.decided_by, OLD.decided_at, OLD.decision_notes) THEN
        RAISE EXCEPTION 'An approved application cannot be edited';
     END IF;
     IF NEW.status = 'Cancelled' AND EXISTS (SELECT 1 FROM leases WHERE application_id = OLD.application_id) THEN
        RAISE EXCEPTION 'A lease has already been created from this application, so it cannot be cancelled';
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION check_lease_application() RETURNS trigger AS $$
DECLARE st VARCHAR(20);
BEGIN
  IF NEW.application_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.application_id IS NOT DISTINCT FROM OLD.application_id THEN RETURN NEW; END IF;
  SELECT status INTO st FROM rental_applications WHERE application_id = NEW.application_id FOR UPDATE;
  IF st IS DISTINCT FROM 'Approved' THEN
     RAISE EXCEPTION 'Only approved applications can become leases (this application is %)', COALESCE(lower(st), 'missing');
  END IF;
  IF EXISTS (SELECT 1 FROM leases WHERE application_id = NEW.application_id AND lease_id IS DISTINCT FROM NEW.lease_id) THEN
     RAISE EXCEPTION 'A lease was already created from this application';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

-- Leases: the original status list and no new columns
DROP TRIGGER IF EXISTS trg_lease_workflow ON leases;
DROP FUNCTION IF EXISTS lease_workflow();
ALTER TABLE leases DROP CONSTRAINT IF EXISTS chk_lease_cancelled;
ALTER TABLE leases DROP CONSTRAINT IF EXISTS chk_lease_status;
ALTER TABLE leases ADD CONSTRAINT leases_status_check
    CHECK (status IN ('Draft','Pending Approval','Active','Expired','Terminated'));
ALTER TABLE leases DROP COLUMN IF EXISTS cancellation_reason;
ALTER TABLE leases DROP COLUMN IF EXISTS cancelled_by;
ALTER TABLE leases DROP COLUMN IF EXISTS cancelled_at;
