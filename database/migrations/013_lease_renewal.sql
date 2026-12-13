-- 013: lease renewal as a normal draft (P6). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test. No tables are dropped; pms_app keeps its grants.

-- The lease this one renews (empty for an ordinary lease)
ALTER TABLE leases ADD COLUMN IF NOT EXISTS renewal_of BIGINT REFERENCES leases(lease_id);

-- At most one open renewal per lease (a cancelled renewal does not count)
CREATE UNIQUE INDEX IF NOT EXISTS ux_lease_one_open_renewal ON leases (renewal_of)
    WHERE renewal_of IS NOT NULL AND status <> 'Cancelled';

-- Same tenant and unit, starts after the original ends; the link never changes
CREATE OR REPLACE FUNCTION check_lease_renewal() RETURNS trigger AS $$
DECLARE o leases%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.renewal_of IS DISTINCT FROM OLD.renewal_of THEN
     RAISE EXCEPTION 'The renewal link of a lease cannot be changed';
  END IF;
  IF NEW.renewal_of IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO o FROM leases WHERE lease_id = NEW.renewal_of;
  IF NOT FOUND THEN RAISE EXCEPTION 'The lease being renewed was not found'; END IF;
  IF (NEW.tenant_id, NEW.unit_id) IS DISTINCT FROM (o.tenant_id, o.unit_id) THEN
     RAISE EXCEPTION 'A renewal must be for the same tenant and unit as the lease it renews';
  END IF;
  IF NEW.start_date <= o.end_date THEN
     RAISE EXCEPTION 'A renewal must start after the current lease ends (%)', o.end_date;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_check_lease_renewal ON leases;
CREATE TRIGGER trg_check_lease_renewal BEFORE INSERT OR UPDATE OF renewal_of, start_date, tenant_id, unit_id ON leases
  FOR EACH ROW EXECUTE FUNCTION check_lease_renewal();
