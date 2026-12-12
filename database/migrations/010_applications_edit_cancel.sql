ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ;
ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancelled_by        BIGINT REFERENCES users(user_id);
ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE rental_applications ADD COLUMN IF NOT EXISTS cancellation_source VARCHAR(10);

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'rental_applications'::regclass AND contype = 'c'
             AND ((pg_get_constraintdef(oid) LIKE '%Withdrawn%' AND pg_get_constraintdef(oid) LIKE '%Under Review%')
                  OR pg_get_constraintdef(oid) LIKE '%decided_by%')
  LOOP
    EXECUTE format('ALTER TABLE rental_applications DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Replaced old rule: %', r.conname;
  END LOOP;
END $$;

ALTER TABLE rental_applications ADD CONSTRAINT chk_app_status
    CHECK (status IN ('Pending','Under Review','Approved','Rejected','Withdrawn','Cancelled'));

ALTER TABLE rental_applications ADD CONSTRAINT chk_app_decided
    CHECK ((status IN ('Approved','Rejected','Cancelled')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL));

ALTER TABLE rental_applications DROP CONSTRAINT IF EXISTS chk_app_cancelled;
ALTER TABLE rental_applications ADD CONSTRAINT chk_app_cancelled
    CHECK ((status = 'Cancelled') = (cancelled_at IS NOT NULL)
       AND (cancelled_at IS NULL) = (cancelled_by IS NULL)
       AND (cancelled_at IS NULL) = (cancellation_reason IS NULL)
       AND (cancelled_at IS NULL) = (cancellation_source IS NULL)
       AND (cancellation_source IS NULL OR cancellation_source IN ('Tenant','Staff'))
       AND (cancellation_reason IS NULL OR btrim(cancellation_reason) <> ''));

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

DROP TRIGGER IF EXISTS trg_protect_applications ON rental_applications;
CREATE TRIGGER trg_protect_applications BEFORE UPDATE OR DELETE ON rental_applications
  FOR EACH ROW EXECUTE FUNCTION protect_applications();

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

DROP TRIGGER IF EXISTS trg_check_lease_application ON leases;
CREATE TRIGGER trg_check_lease_application BEFORE INSERT OR UPDATE OF application_id ON leases
  FOR EACH ROW EXECUTE FUNCTION check_lease_application();

