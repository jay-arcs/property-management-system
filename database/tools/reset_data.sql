-- Empties every data table of property_mgmt. Run as postgres with -v ON_ERROR_STOP=1 --single-transaction.
DO $$
DECLARE
  data_tables text[] := ARRAY['audit_logs', 'buildings', 'complaint_responses', 'complaints', 'contracts', 'inspections',
    'lease_amendments', 'leases', 'maintenance_assignments', 'maintenance_notes', 'maintenance_requests', 'mfa_recovery_codes',
    'notice_recipients', 'notices', 'password_history', 'payment_allocations', 'payments', 'properties', 'property_photos', 'property_staff', 'record_history',
    'rent_bills', 'rental_applications', 'session', 'tenant_registrations', 'tenants', 'units', 'users', 'utility_bills'];
  kept text[] := ARRAY['roles', 'system_settings'];
  marker text := shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database');
  extra text;
  t text;
  n bigint;
  roles_before bigint;
  settings_before bigint;
  triggers_before bigint;
BEGIN
  IF current_database() <> 'property_mgmt' THEN
    RAISE EXCEPTION 'STOPPED: connected to %, not property_mgmt. Nothing was deleted.', current_database();
  END IF;
  IF marker IS DISTINCT FROM 'PMS_INSTANCE=main' THEN
    RAISE EXCEPTION 'STOPPED: property_mgmt is not marked PMS_INSTANCE=main (comment: %). Nothing was deleted.', coalesce(marker, 'none');
  END IF;
  SELECT string_agg(tablename, ', ') INTO extra FROM pg_tables
   WHERE schemaname = 'public' AND NOT (tablename = ANY (data_tables || kept));
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION 'STOPPED: unknown table(s) %. Check the script first. Nothing was deleted.', extra;
  END IF;

  SELECT count(*) INTO roles_before FROM roles;
  SELECT count(*) INTO settings_before FROM system_settings;
  SELECT count(*) INTO triggers_before FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D';

  EXECUTE 'TRUNCATE ' || (SELECT string_agg(format('public.%I', x), ', ') FROM unnest(data_tables) x) || ' RESTART IDENTITY CASCADE';

  IF roles_before <> 7 OR (SELECT count(*) FROM roles) <> 7 THEN
    RAISE EXCEPTION 'STOPPED: roles must keep its 7 rows. Nothing was deleted.';
  END IF;
  IF (SELECT count(*) FROM system_settings) <> settings_before THEN
    RAISE EXCEPTION 'STOPPED: system_settings changed. Nothing was deleted.';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D') <> triggers_before THEN
    RAISE EXCEPTION 'STOPPED: the triggers changed. Nothing was deleted.';
  END IF;
  FOREACH t IN ARRAY data_tables LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    IF n <> 0 THEN RAISE EXCEPTION 'STOPPED: % still has % rows. Nothing was deleted.', t, n; END IF;
  END LOOP;

  RAISE NOTICE 'Emptied % tables (all now 0 rows); identity numbers restart at 1.', array_length(data_tables, 1);
  RAISE NOTICE 'Kept: roles % rows, system_settings % rows, % triggers still enabled.', roles_before, settings_before, triggers_before;
END $$;
