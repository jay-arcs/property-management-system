-- Run as postgres:  psql -U postgres -d property_mgmt -f database/migrations/004_admin_contracts.sql
-- 1) Administrators manage property staff assignments, so the app account needs DELETE on that one table.
GRANT DELETE ON property_staff TO pms_app;
-- 2) Contract records are permanent: a new upload creates a new version; old versions can never change or vanish.
DROP TRIGGER IF EXISTS trg_contracts_immutable ON contracts;
CREATE TRIGGER trg_contracts_immutable BEFORE UPDATE OR DELETE ON contracts
  FOR EACH ROW EXECUTE FUNCTION block_record_changes();
