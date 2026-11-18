ALTER TABLE users
    ADD COLUMN IF NOT EXISTS mfa_enabled      BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS mfa_secret_enc   TEXT,
    ADD COLUMN IF NOT EXISTS mfa_enrolled_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS mfa_last_step    BIGINT,
    ADD COLUMN IF NOT EXISTS mfa_failed_count INTEGER NOT NULL DEFAULT 0 CHECK (mfa_failed_count >= 0),
    ADD COLUMN IF NOT EXISTS mfa_locked_until TIMESTAMPTZ;


ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_mfa_has_secret;
ALTER TABLE users ADD CONSTRAINT chk_mfa_has_secret CHECK (mfa_enabled = FALSE OR mfa_secret_enc IS NOT NULL);

CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
    code_id    BIGSERIAL PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(user_id),
    code_hash  TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_mfa_codes_unused ON mfa_recovery_codes (user_id) WHERE used_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_recovery_codes TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
