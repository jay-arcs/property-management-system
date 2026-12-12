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
