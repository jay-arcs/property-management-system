-- Phase 3, step 1 (Maintenance). Run once as the database owner (postgres) against property_mgmt.
-- Everything here is additive: no existing row is deleted or rewritten, except that
-- reported_urgency is filled in from the existing priority of each old request.

-- 1. Title and the tenant's own urgency indication ------------------------------------------
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS title VARCHAR(150);
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS reported_urgency VARCHAR(10);

ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_title;
ALTER TABLE maintenance_requests ADD CONSTRAINT chk_mreq_title
    CHECK (title IS NULL OR length(btrim(title)) BETWEEN 3 AND 150);
ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_urgency;
ALTER TABLE maintenance_requests ADD CONSTRAINT chk_mreq_urgency
    CHECK (reported_urgency IS NULL OR reported_urgency IN ('Low','Normal','High','Urgent'));

UPDATE maintenance_requests SET reported_urgency = priority WHERE reported_urgency IS NULL;

-- 2. Maintenance requests can never be deleted (history rows point at them) ------------------
CREATE OR REPLACE FUNCTION block_record_deletes() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% records cannot be deleted', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_mreq_no_delete ON maintenance_requests;
CREATE TRIGGER trg_mreq_no_delete BEFORE DELETE ON maintenance_requests
    FOR EACH ROW EXECUTE FUNCTION block_record_deletes();

-- 3. Shared activity history -------------------------------------------------------------------
-- One real foreign-key column per module. The CHECK below requires EXACTLY ONE of them to be filled,
-- so every history row points at a record that really exists (the database enforces it).
CREATE TABLE IF NOT EXISTS record_history (
    history_id             BIGSERIAL PRIMARY KEY,
    maintenance_request_id BIGINT REFERENCES maintenance_requests(request_id),
    complaint_id           BIGINT REFERENCES complaints(complaint_id),
    application_id         BIGINT REFERENCES rental_applications(application_id),
    lease_id               BIGINT REFERENCES leases(lease_id),
    amendment_id           BIGINT REFERENCES lease_amendments(amendment_id),
    inspection_id          BIGINT REFERENCES inspections(inspection_id),
    actor_user_id          BIGINT REFERENCES users(user_id),
    event_type             VARCHAR(40)  NOT NULL,
    summary                VARCHAR(300) NOT NULL,          -- plain sentence, safe to show to the tenant
    changes                JSONB,                          -- old and new values, staff only
    reason                 TEXT,                           -- staff only
    tenant_visible         BOOLEAN NOT NULL DEFAULT FALSE, -- set by the server, never by the browser
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_history_one_target CHECK (
        num_nonnulls(maintenance_request_id, complaint_id, application_id, lease_id, amendment_id, inspection_id) = 1)
);
CREATE INDEX IF NOT EXISTS ix_history_mreq  ON record_history (maintenance_request_id, created_at) WHERE maintenance_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_cmpl  ON record_history (complaint_id, created_at)           WHERE complaint_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_app   ON record_history (application_id, created_at)         WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_lease ON record_history (lease_id, created_at)               WHERE lease_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_amend ON record_history (amendment_id, created_at)           WHERE amendment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_history_insp  ON record_history (inspection_id, created_at)          WHERE inspection_id IS NOT NULL;

-- Rows can be added but never changed or removed (same trigger function as maintenance_notes, migration 003)
DROP TRIGGER IF EXISTS trg_history_immutable ON record_history;
CREATE TRIGGER trg_history_immutable BEFORE UPDATE OR DELETE ON record_history
    FOR EACH ROW EXECUTE FUNCTION block_record_changes();

GRANT SELECT, INSERT ON record_history TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
