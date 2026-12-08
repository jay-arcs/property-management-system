-- UNDO for migration 009. Run as postgres ONLY if you must go back to the old complaints code.
-- WARNING: this permanently removes complaint titles and withdrawal reasons.
-- It refuses to run while any complaint is Withdrawn (the old status rule cannot hold them).
-- It is kept in database/rollback so it is never run by accident together with the migrations.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM complaints WHERE status = 'Withdrawn') THEN
    RAISE EXCEPTION 'Withdrawn complaints exist. Rolling back would lose them. Nothing was changed.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_complaints_no_delete ON complaints;
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_withdrawn;
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_title;
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS chk_complaints_status;
ALTER TABLE complaints ADD CONSTRAINT complaints_status_check
    CHECK (status IN ('Open','Under Review','Resolved','Closed'));
ALTER TABLE complaints DROP COLUMN IF EXISTS withdrawal_reason;
ALTER TABLE complaints DROP COLUMN IF EXISTS withdrawn_at;
ALTER TABLE complaints DROP COLUMN IF EXISTS title;
