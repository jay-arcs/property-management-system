-- Phase 3, step 2 (Complaints). Run once as the database owner (postgres) against property_mgmt.
-- Additive: no existing row is deleted or rewritten. Old complaints keep working (they show their category as the title).

-- 1. New columns -----------------------------------------------------------------------------
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS title VARCHAR(150);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS withdrawal_reason TEXT;

-- 2. Replace the status rule so that 'Withdrawn' is allowed ------------------------------------
-- The old rule has a name that PostgreSQL generated, so it is found by what it says (a list of statuses
-- that includes 'Open' and 'Under Review'). The separate rule about the resolution text is left alone.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'complaints'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%Under Review%'
             AND pg_get_constraintdef(oid) LIKE '%Open%'
  LOOP
    EXECUTE format('ALTER TABLE complaints DROP CONSTRAINT %I', r.conname);
    RAISE NOTICE 'Replaced old status rule: %', r.conname;
  END LOOP;
END $$;

ALTER TABLE complaints ADD CONSTRAINT chk_complaints_status
    CHECK (status IN ('Open','Under Review','Resolved','Closed','Withdrawn'));

ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_title;
ALTER TABLE complaints ADD CONSTRAINT chk_complaints_title
    CHECK (title IS NULL OR length(btrim(title)) BETWEEN 3 AND 150);

-- A withdrawn complaint has a date and a reason; no other complaint has either.
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_withdrawn;
ALTER TABLE complaints ADD CONSTRAINT chk_complaints_withdrawn
    CHECK (((status = 'Withdrawn') = (withdrawn_at IS NOT NULL)) AND ((withdrawn_at IS NULL) = (withdrawal_reason IS NULL)));

-- 3. Complaints can never be deleted (history and responses point at them) ---------------------
-- block_record_deletes() was created by migration 008.
DROP TRIGGER IF EXISTS trg_complaints_no_delete ON complaints;
CREATE TRIGGER trg_complaints_no_delete BEFORE DELETE ON complaints
    FOR EACH ROW EXECUTE FUNCTION block_record_deletes();
