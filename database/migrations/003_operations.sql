-- Run as postgres:  psql -U postgres -d property_mgmt -f database/migrations/003_operations.sql
-- Adds: maintenance work notes, complaint responses, system-generated notices (no human author, de-duplicated).

ALTER TABLE notices ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE notices ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(100);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notices_dedupe ON notices (dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS maintenance_notes (
    note_id    BIGSERIAL PRIMARY KEY,
    request_id BIGINT NOT NULL REFERENCES maintenance_requests(request_id),
    author_id  BIGINT NOT NULL REFERENCES users(user_id),
    body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_mnotes_request ON maintenance_notes (request_id);

CREATE TABLE IF NOT EXISTS complaint_responses (
    response_id  BIGSERIAL PRIMARY KEY,
    complaint_id BIGINT NOT NULL REFERENCES complaints(complaint_id),
    author_id    BIGINT NOT NULL REFERENCES users(user_id),
    body         TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_cresp_complaint ON complaint_responses (complaint_id);

-- Notes and responses are a permanent record
CREATE OR REPLACE FUNCTION block_record_changes() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is a permanent record and cannot be changed or deleted', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_mnotes_immutable ON maintenance_notes;
CREATE TRIGGER trg_mnotes_immutable BEFORE UPDATE OR DELETE ON maintenance_notes FOR EACH ROW EXECUTE FUNCTION block_record_changes();
DROP TRIGGER IF EXISTS trg_cresp_immutable ON complaint_responses;
CREATE TRIGGER trg_cresp_immutable BEFORE UPDATE OR DELETE ON complaint_responses FOR EACH ROW EXECUTE FUNCTION block_record_changes();

-- Tables created after roles.sql need their own grants for the app account
GRANT SELECT, INSERT ON maintenance_notes, complaint_responses TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
