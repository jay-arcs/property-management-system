CREATE ROLE pms_app LOGIN PASSWORD 'PmsApp_2026_Secure';
GRANT CONNECT ON DATABASE property_mgmt TO pms_app;
GRANT USAGE ON SCHEMA public TO pms_app;

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;

GRANT DELETE ON session TO pms_app;
GRANT DELETE ON notice_recipients TO pms_app;

REVOKE UPDATE ON audit_logs FROM pms_app;
REVOKE UPDATE ON roles FROM pms_app;
REVOKE INSERT, UPDATE ON roles FROM pms_app;
