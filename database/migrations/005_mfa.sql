-- Run as postgres:  psql -U postgres -d property_mgmt -f database/migrations/005_mfa.sql
-- Multi-factor authentication (TOTP). Extends the EXISTING users table; no second user system is created.
--   mfa_enabled        true only after the user proved they can generate a valid code
--   mfa_secret_enc     the TOTP secret, encrypted (AES-256-GCM) with a key that lives in the environment, never in the database
--   mfa_enrolled_at    when MFA was switched on
--   mfa_last_step      the last accepted 30-second time step (blocks replay of an already-used code)
--   mfa_failed_count / mfa_locked_until   brute-force protection for the 6-digit code, separate from password lockout

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS mfa_enabled      BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS mfa_secret_enc   TEXT,
    ADD COLUMN IF NOT EXISTS mfa_enrolled_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS mfa_last_step    BIGINT,
    ADD COLUMN IF NOT EXISTS mfa_failed_count INTEGER NOT NULL DEFAULT 0 CHECK (mfa_failed_count >= 0),
    ADD COLUMN IF NOT EXISTS mfa_locked_until TIMESTAMPTZ;

-- An account cannot claim MFA is on without having a secret
ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_mfa_has_secret;
ALTER TABLE users ADD CONSTRAINT chk_mfa_has_secret CHECK (mfa_enabled = FALSE OR mfa_secret_enc IS NOT NULL);

-- Single-use recovery codes. Only salted hashes are stored; the plain codes are shown to the user once.
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
    code_id    BIGSERIAL PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(user_id),
    code_hash  TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_mfa_codes_unused ON mfa_recovery_codes (user_id) WHERE used_at IS NULL;

-- Tables created after roles.sql need explicit grants. DELETE is needed to replace a whole set when codes are regenerated.
GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_recovery_codes TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
