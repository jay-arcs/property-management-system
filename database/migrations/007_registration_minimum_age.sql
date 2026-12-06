-- Phase 2 improvement: database backstop for the minimum age of 18 on tenant registrations.
-- The API already enforces the rule. This trigger stops an under-18 birth date even if the rule is bypassed
-- (a bug, or a direct database write by the application role). It checks inserts and birth-date changes only,
-- so existing rows and the approval step are not affected. Run once as the database owner (postgres).

CREATE OR REPLACE FUNCTION check_registration_age() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.birth_date IS DISTINCT FROM OLD.birth_date THEN
     IF NEW.birth_date > (CURRENT_DATE - make_interval(years => 18))::date THEN
        RAISE EXCEPTION 'Applicants must be at least 18 years old' USING ERRCODE = '23514';
     END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_registration_min_age ON tenant_registrations;
CREATE TRIGGER trg_registration_min_age BEFORE INSERT OR UPDATE ON tenant_registrations
  FOR EACH ROW EXECUTE FUNCTION check_registration_age();
