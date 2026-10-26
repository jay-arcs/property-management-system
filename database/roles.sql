-- Run as postgres AFTER schema.sql. CHANGE THE PASSWORD before running.
-- The application connects as pms_app (least privilege; never a superuser).
CREATE ROLE pms_app LOGIN PASSWORD 'PmsApp_2026_Secure';
GRANT CONNECT ON DATABASE property_mgmt TO pms_app;
GRANT USAGE ON SCHEMA public TO pms_app;

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

-- No hard deletes on business data. Only sessions may be deleted (expired-session cleanup).
GRANT DELETE ON session TO pms_app;
GRANT DELETE ON notice_recipients TO pms_app;

-- Reference/config tables and audit log are insert-only or read-only for the app:
REVOKE UPDATE ON audit_logs FROM pms_app;
REVOKE UPDATE ON roles FROM pms_app;
REVOKE INSERT, UPDATE ON roles FROM pms_app;
