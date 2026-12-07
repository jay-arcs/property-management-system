-- UNDO for migration 008. Run as postgres ONLY if you must go back to the old maintenance code.
-- WARNING: this permanently removes the activity history and all maintenance titles.
-- It is kept in database/rollback so it is never run by accident together with the migrations.

DROP TABLE IF EXISTS record_history;
DROP TRIGGER IF EXISTS trg_mreq_no_delete ON maintenance_requests;
DROP FUNCTION IF EXISTS block_record_deletes();
ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_title;
ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_urgency;
ALTER TABLE maintenance_requests DROP COLUMN IF EXISTS title;
ALTER TABLE maintenance_requests DROP COLUMN IF EXISTS reported_urgency;
