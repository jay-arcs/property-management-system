DO $$
DECLARE
  marker TEXT := shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database');
  removed BIGINT;
BEGIN
  IF current_database() <> 'property_mgmt_test' THEN
    RAISE EXCEPTION 'STOPPED: connected to %, not property_mgmt_test. Nothing was deleted.', current_database();
  END IF;
  IF marker IS DISTINCT FROM 'PMS_INSTANCE=test' THEN
    RAISE EXCEPTION 'STOPPED: % is not marked PMS_INSTANCE=test (comment: %). Nothing was deleted.', current_database(), coalesce(marker, 'none');
  END IF;
  DELETE FROM session;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF (SELECT count(*) FROM session) <> 0 THEN
    RAISE EXCEPTION 'STOPPED: sessions remain after the delete. Nothing was deleted.';
  END IF;
  RAISE NOTICE 'Removed % restored session(s) from property_mgmt_test; 0 remain.', removed;
END $$;
