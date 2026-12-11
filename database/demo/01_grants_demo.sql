-- Phase 5, D1 (P4): the grants of database/roles.sql for the demo database. It runs right after schema.sql and
-- BEFORE the migrations, the same order the original database was built in (the migrations then add their own grants).
-- Differences from roles.sql, on purpose:
--   * no CREATE ROLE: pms_app already exists (roles are shared by all databases of the server);
--   * CONNECT is granted on property_mgmt_demo instead of property_mgmt.
-- The demo uses the same login, pms_app, because protect_leases() (migration 001) checks current_user = 'pms_app'.
GRANT CONNECT ON DATABASE property_mgmt_demo TO pms_app;
GRANT USAGE ON SCHEMA public TO pms_app;

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

GRANT DELETE ON session TO pms_app;
GRANT DELETE ON notice_recipients TO pms_app;

REVOKE UPDATE ON audit_logs FROM pms_app;
REVOKE UPDATE ON roles FROM pms_app;
REVOKE INSERT, UPDATE ON roles FROM pms_app;
