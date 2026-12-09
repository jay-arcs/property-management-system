-- UNDO for migration 010. Run as postgres ONLY if you must go back to the old applications code:
--   psql -U postgres -d property_mgmt -1 -v ON_ERROR_STOP=1 -f database/rollback/010_rollback_applications.sql
-- WARNING: this removes the cancellation columns. It refuses to run while any application is Cancelled
-- (the old status rule cannot hold them). Application history rows in record_history are kept (they are permanent).
-- It is kept in database/rollback so it is never run by accident together with the migrations.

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
