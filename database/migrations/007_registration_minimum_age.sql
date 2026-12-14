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
