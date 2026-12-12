DO $$
DECLARE
  marker TEXT := shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database');
BEGIN
  IF current_database() <> 'property_mgmt_demo' THEN
    RAISE EXCEPTION 'STOPPED: connected to %, not property_mgmt_demo. Nothing was changed.', current_database();
  END IF;
  IF marker IS DISTINCT FROM 'PMS_INSTANCE=demo' THEN
    RAISE EXCEPTION 'STOPPED: % is not marked PMS_INSTANCE=demo (comment: %). Nothing was changed.', current_database(), coalesce(marker, 'none');
  END IF;
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'STOPPED: run the build as postgres (current user: %). Nothing was changed.', current_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace)
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'STOPPED: % is not empty. The build runs only once, on a new database. Nothing was changed.', current_database();
  END IF;
  RAISE NOTICE 'Guard passed: % is the empty demo database.', current_database();
END $$;
