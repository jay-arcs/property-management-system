DROP TABLE IF EXISTS record_history;
DROP TRIGGER IF EXISTS trg_mreq_no_delete ON maintenance_requests;
DROP FUNCTION IF EXISTS block_record_deletes();
ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_title;
ALTER TABLE maintenance_requests DROP CONSTRAINT IF EXISTS chk_mreq_urgency;
ALTER TABLE maintenance_requests DROP COLUMN IF EXISTS title;
ALTER TABLE maintenance_requests DROP COLUMN IF EXISTS reported_urgency;
