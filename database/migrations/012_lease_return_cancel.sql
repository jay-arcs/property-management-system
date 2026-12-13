-- 012: lease return and cancel draft, amendment reject and cancel (P5). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test. No tables are dropped; pms_app keeps its grants.

-- 1. Leases: new final status Cancelled (drafts only) ---------------------------------------
ALTER TABLE leases ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ;
ALTER TABLE leases ADD COLUMN IF NOT EXISTS cancelled_by        BIGINT REFERENCES users(user_id);
ALTER TABLE leases ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

-- Replace the old status list (its name was chosen by PostgreSQL, so find it by its text)
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'leases'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%Pending Approval%' AND pg_get_constraintdef(oid) NOT LIKE '%approved_at%'
  LOOP
    EXECUTE format('ALTER TABLE leases DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Replaced old rule: %', r.conname;
  END LOOP;
END $$;

ALTER TABLE leases ADD CONSTRAINT chk_lease_status
    CHECK (status IN ('Draft','Pending Approval','Active','Expired','Terminated','Cancelled'));

ALTER TABLE leases DROP CONSTRAINT IF EXISTS chk_lease_cancelled;
ALTER TABLE leases ADD CONSTRAINT chk_lease_cancelled
    CHECK ((status = 'Cancelled') = (cancelled_at IS NOT NULL)
       AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
       AND (cancelled_at IS NULL) = (cancellation_reason IS NULL)
       AND (cancellation_reason IS NULL OR btrim(cancellation_reason) <> ''));

-- Draft and pending rules (approved leases keep the protect_leases rules from migration 001)
CREATE OR REPLACE FUNCTION lease_workflow() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'Cancelled' THEN
     RAISE EXCEPTION 'Lease % was cancelled and can no longer be changed', OLD.lease_id;
  END IF;
  IF NEW.status = 'Cancelled' AND OLD.status <> 'Draft' THEN
     RAISE EXCEPTION 'Only draft leases can be cancelled (lease % is %)', OLD.lease_id, lower(OLD.status);
  END IF;
  IF NEW.status = 'Draft' AND OLD.status NOT IN ('Draft','Pending Approval') THEN
     RAISE EXCEPTION 'Only a lease pending approval can go back to draft (lease % is %)', OLD.lease_id, lower(OLD.status);
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lease_workflow ON leases;
CREATE TRIGGER trg_lease_workflow BEFORE UPDATE ON leases
  FOR EACH ROW EXECUTE FUNCTION lease_workflow();

-- 2. An application can be used again when its only lease was cancelled ----------------------
-- Same as migration 010, except that cancelled leases are ignored.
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
     IF NEW.status = 'Cancelled' AND EXISTS (SELECT 1 FROM leases WHERE application_id = OLD.application_id AND status <> 'Cancelled') THEN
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
  IF EXISTS (SELECT 1 FROM leases WHERE application_id = NEW.application_id AND lease_id IS DISTINCT FROM NEW.lease_id
             AND status <> 'Cancelled') THEN
     RAISE EXCEPTION 'A lease was already created from this application';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

-- 3. Amendments: reject and cancel ---------------------------------------------------------
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS rejected_at     TIMESTAMPTZ;
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS rejected_by     BIGINT REFERENCES users(user_id);
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS cancelled_at    TIMESTAMPTZ;
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS cancelled_by    BIGINT REFERENCES users(user_id);
ALTER TABLE lease_amendments ADD COLUMN IF NOT EXISTS decision_reason TEXT;

-- At most one decision: approved, rejected or cancelled
ALTER TABLE lease_amendments DROP CONSTRAINT IF EXISTS chk_amend_decision;
ALTER TABLE lease_amendments ADD CONSTRAINT chk_amend_decision
    CHECK (num_nonnulls(approved_at, rejected_at, cancelled_at) <= 1
       AND (rejected_at IS NULL) = (rejected_by IS NULL)
       AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
       AND (rejected_at IS NOT NULL OR cancelled_at IS NOT NULL) = (decision_reason IS NOT NULL)
       AND (decision_reason IS NULL OR btrim(decision_reason) <> ''));

CREATE OR REPLACE FUNCTION protect_lease_amendments() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
     RAISE EXCEPTION 'Lease amendments cannot be deleted; reject or cancel them instead';
  END IF;
  IF num_nonnulls(OLD.approved_at, OLD.rejected_at, OLD.cancelled_at) > 0 THEN
     RAISE EXCEPTION 'This amendment was already decided and can no longer be changed';
  END IF;
  IF (NEW.lease_id, NEW.new_end_date, NEW.new_monthly_rent, NEW.reason, NEW.requested_by, NEW.created_at)
     IS DISTINCT FROM (OLD.lease_id, OLD.new_end_date, OLD.new_monthly_rent, OLD.reason, OLD.requested_by, OLD.created_at) THEN
     RAISE EXCEPTION 'The requested change of an amendment cannot be edited';
  END IF;
  IF NEW.rejected_by IS NOT NULL AND NEW.rejected_by = OLD.requested_by THEN
     RAISE EXCEPTION 'An amendment must be rejected by someone other than the person who requested it';
  END IF;
  IF NEW.cancelled_by IS NOT NULL AND NEW.cancelled_by <> OLD.requested_by THEN
     RAISE EXCEPTION 'Only the person who requested an amendment can cancel it';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_lease_amendments ON lease_amendments;
CREATE TRIGGER trg_protect_lease_amendments BEFORE UPDATE OR DELETE ON lease_amendments
  FOR EACH ROW EXECUTE FUNCTION protect_lease_amendments();

-- Same as migration 001, plus: rejected and cancelled amendments cannot be approved
CREATE OR REPLACE FUNCTION apply_lease_amendment(p_amendment_id BIGINT, p_approver BIGINT)
RETURNS VOID AS $$
DECLARE a lease_amendments%ROWTYPE; l leases%ROWTYPE;
BEGIN
  SELECT * INTO a FROM lease_amendments WHERE amendment_id = p_amendment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Amendment not found'; END IF;
  IF a.approved_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was already approved'; END IF;
  IF a.rejected_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was rejected and cannot be approved'; END IF;
  IF a.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'This amendment was cancelled and cannot be approved'; END IF;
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
