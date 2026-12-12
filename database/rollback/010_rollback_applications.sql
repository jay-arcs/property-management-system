DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM rental_applications WHERE status = 'Cancelled') THEN
    RAISE EXCEPTION 'Cancelled applications exist. Rolling back would lose them. Nothing was changed.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_check_lease_application ON leases;
DROP FUNCTION IF EXISTS check_lease_application();
DROP TRIGGER IF EXISTS trg_protect_applications ON rental_applications;
DROP FUNCTION IF EXISTS protect_applications();

ALTER TABLE rental_applications DROP CONSTRAINT IF EXISTS chk_app_cancelled;
ALTER TABLE rental_applications DROP CONSTRAINT IF EXISTS chk_app_decided;
ALTER TABLE rental_applications DROP CONSTRAINT IF EXISTS chk_app_status;

-- The two original rules from schema.sql
ALTER TABLE rental_applications ADD CONSTRAINT rental_applications_status_check
    CHECK (status IN ('Pending','Under Review','Approved','Rejected','Withdrawn'));
ALTER TABLE rental_applications ADD CONSTRAINT rental_applications_check
    CHECK ((status IN ('Approved','Rejected')) = (decided_by IS NOT NULL AND decided_at IS NOT NULL));

ALTER TABLE rental_applications DROP COLUMN IF EXISTS cancellation_source;
ALTER TABLE rental_applications DROP COLUMN IF EXISTS cancellation_reason;
ALTER TABLE rental_applications DROP COLUMN IF EXISTS cancelled_by;
ALTER TABLE rental_applications DROP COLUMN IF EXISTS cancelled_at;
