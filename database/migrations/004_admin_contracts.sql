GRANT DELETE ON property_staff TO pms_app;
DROP TRIGGER IF EXISTS trg_contracts_immutable ON contracts;
CREATE TRIGGER trg_contracts_immutable BEFORE UPDATE OR DELETE ON contracts
  FOR EACH ROW EXECUTE FUNCTION block_record_changes();
