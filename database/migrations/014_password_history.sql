-- 014: password history (users cannot reuse their last 5 passwords). Run as postgres with
-- -v ON_ERROR_STOP=1 --single-transaction, on property_mgmt and on property_mgmt_test. No table is changed or dropped.

CREATE TABLE IF NOT EXISTS password_history (
    history_id    BIGSERIAL PRIMARY KEY,
    user_id       BIGINT NOT NULL REFERENCES users(user_id),
    password_hash TEXT NOT NULL CHECK (password_hash LIKE '$2%'),   -- an earlier bcrypt hash, never the password
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()                -- when this password stopped being used
);
CREATE INDEX IF NOT EXISTS ix_password_history_user ON password_history (user_id, created_at DESC);

-- The app may only read and add rows: the history cannot be edited or removed through it.
GRANT SELECT, INSERT ON password_history TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
