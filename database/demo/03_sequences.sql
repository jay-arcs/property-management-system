-- Phase 5, D1 (P6): after copy-accounts.js, move the ID counters past the copied IDs so new rows never collide.
-- Run by the owner as postgres (pms_app has no UPDATE on sequences, as in the original):
--   psql -U postgres -h localhost -d property_mgmt_demo -1 -v ON_ERROR_STOP=1 -f database\demo\03_sequences.sql
-- Safe to run again (it always sets each counter to the highest ID in its table).
DO $$
DECLARE
  marker TEXT := shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database');
BEGIN
  IF current_database() <> 'property_mgmt_demo' OR marker IS DISTINCT FROM 'PMS_INSTANCE=demo' THEN
    RAISE EXCEPTION 'STOPPED: connected to % (marker %), not the marked demo database. Nothing was changed.', current_database(), coalesce(marker, 'none');
  END IF;
  IF (SELECT count(*) FROM users) <> 10 OR (SELECT count(*) FROM tenants) <> 2 OR (SELECT count(*) FROM mfa_recovery_codes) <> 100 THEN
    RAISE EXCEPTION 'STOPPED: the account copy is not complete (expected 10 users, 2 tenants, 100 recovery codes). Nothing was changed.';
  END IF;
  PERFORM setval(pg_get_serial_sequence('users', 'user_id'), (SELECT max(user_id) FROM users));
  PERFORM setval(pg_get_serial_sequence('tenants', 'tenant_id'), (SELECT max(tenant_id) FROM tenants));
  PERFORM setval(pg_get_serial_sequence('mfa_recovery_codes', 'code_id'), (SELECT max(code_id) FROM mfa_recovery_codes));
END $$;

SELECT 'users' AS counter, (SELECT max(user_id) FROM users) AS highest_id, (SELECT last_value FROM users_user_id_seq) AS counter_value
UNION ALL SELECT 'tenants', (SELECT max(tenant_id) FROM tenants), (SELECT last_value FROM tenants_tenant_id_seq)
UNION ALL SELECT 'mfa_recovery_codes', (SELECT max(code_id) FROM mfa_recovery_codes), (SELECT last_value FROM mfa_recovery_codes_code_id_seq)
UNION ALL SELECT 'audit_logs', (SELECT max(audit_id) FROM audit_logs), (SELECT last_value FROM audit_logs_audit_id_seq);
