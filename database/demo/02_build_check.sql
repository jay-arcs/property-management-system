-- Phase 5, D1 (P4): LAST file of the one-transaction demo build. If any check fails, the whole build is undone
-- (the database stays empty) and the owner reports the message. Expected after schema.sql + grants + 001 to 010:
--   29 tables, 6 views, 17 triggers, 60 foreign keys; roles 1 to 7 as in the original; one setting;
--   no rows anywhere else: no users (migration 002 copies accountant2 only when accountant exists, so it adds none),
--   no staff assignments, no sessions.
DO $$
DECLARE
  t RECORD;
  n BIGINT;
  bad TEXT := '';
BEGIN
  IF current_database() <> 'property_mgmt_demo' THEN
    RAISE EXCEPTION 'STOPPED: connected to %, not property_mgmt_demo', current_database();
  END IF;

  SELECT count(*) INTO n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r';
  IF n <> 29 THEN bad := bad || format(' tables=%s (expected 29);', n); END IF;
  SELECT count(*) INTO n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v';
  IF n <> 6 THEN bad := bad || format(' views=%s (expected 6);', n); END IF;
  SELECT count(*) INTO n FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
   WHERE c.relnamespace = 'public'::regnamespace AND NOT tg.tgisinternal;
  IF n <> 17 THEN bad := bad || format(' triggers=%s (expected 17);', n); END IF;
  SELECT count(*) INTO n FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype = 'f';
  IF n <> 60 THEN bad := bad || format(' foreign keys=%s (expected 60);', n); END IF;

  IF (SELECT string_agg(role_id || ':' || name, ',' ORDER BY role_id) FROM roles) IS DISTINCT FROM
     '1:Administrator,2:Property Owner,3:Property Manager,4:Tenant,5:Maintenance Staff,6:Leasing Officer,7:Accountant' THEN
    bad := bad || ' roles differ from the original;';
  END IF;
  IF (SELECT string_agg(key || '=' || value, ',') FROM system_settings) IS DISTINCT FROM 'lease_expiry_warning_days=60' THEN
    bad := bad || ' system_settings differ from the original;';
  END IF;

  FOR t IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
                                         AND relname NOT IN ('roles', 'system_settings') LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t.relname) INTO n;
    IF n <> 0 THEN bad := bad || format(' %s has %s rows (expected 0);', t.relname, n); END IF;
  END LOOP;

  IF bad <> '' THEN
    RAISE EXCEPTION 'BUILD CHECK FAILED, nothing was kept:%', bad;
  END IF;
  RAISE NOTICE 'Build check passed: 29 tables, 6 views, 17 triggers, 60 foreign keys, roles and settings as in the original, all other tables empty.';
END $$;
