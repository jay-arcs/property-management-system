-- Phase 5, D1 (P4): FIRST file of the one-transaction demo build. Run by the owner as postgres:
--   psql -U postgres -h localhost -d property_mgmt_demo -1 -v ON_ERROR_STOP=1 -f database\demo\00_guard_empty_demo.sql -f database\schema.sql ...
-- Stops the whole build (nothing is kept, because everything runs in one transaction) unless:
--   * the connected database is property_mgmt_demo,
--   * it is marked 'PMS_INSTANCE=demo' (database comment, set only by postgres when the database was created),
--   * it is still empty (no tables, views, sequences or functions of its own in schema public),
--   * the user is postgres (the original tables are owned by postgres, and btree_gist needs it).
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
