-- Undo 017. Removes the file_data columns and puts back the photo protection from 011.
-- WARNING: files stored in the database (FILE_STORAGE=database, the cloud instance) are deleted with the column.
-- On the main and test instances the column is empty (files are on disk), so nothing is lost there.
-- Stop here if this query returns more than 0 on the database you are about to change:
--   SELECT (SELECT count(*) FROM property_photos WHERE file_data IS NOT NULL) + (SELECT count(*) FROM contracts WHERE file_data IS NOT NULL);
CREATE OR REPLACE FUNCTION protect_property_photos() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Property photos cannot be deleted. Remove (hide) them instead.';
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A removed photo cannot be changed.';
  END IF;
  IF NEW.property_id <> OLD.property_id OR NEW.stored_filename <> OLD.stored_filename
     OR NEW.original_filename <> OLD.original_filename OR NEW.mime_type <> OLD.mime_type
     OR NEW.size_bytes <> OLD.size_bytes OR NEW.sha256 <> OLD.sha256
     OR NEW.uploaded_by <> OLD.uploaded_by OR NEW.uploaded_at <> OLD.uploaded_at THEN
    RAISE EXCEPTION 'The file details of a photo cannot be changed.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

ALTER TABLE property_photos DROP CONSTRAINT IF EXISTS chk_photo_file_size;
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_contract_file_size;
ALTER TABLE property_photos DROP COLUMN IF EXISTS file_data;
ALTER TABLE contracts DROP COLUMN IF EXISTS file_data;
