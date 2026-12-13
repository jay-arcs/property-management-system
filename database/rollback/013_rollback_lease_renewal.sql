-- Rollback of 013 (P6). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction.
-- Refuses to run if any renewal exists, so no link is lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM leases WHERE renewal_of IS NOT NULL) THEN
    RAISE EXCEPTION 'Lease renewals exist. Rolling back would lose their links. Nothing was changed.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_check_lease_renewal ON leases;
DROP FUNCTION IF EXISTS check_lease_renewal();
DROP INDEX IF EXISTS ux_lease_one_open_renewal;
ALTER TABLE leases DROP COLUMN IF EXISTS renewal_of;
