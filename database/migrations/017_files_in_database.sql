ALTER TABLE property_photos ADD COLUMN IF NOT EXISTS file_data BYTEA;
ALTER TABLE contracts       ADD COLUMN IF NOT EXISTS file_data BYTEA;

-- Images and PDFs are already compressed: store them as they are, without trying to compress them again
ALTER TABLE property_photos ALTER COLUMN file_data SET STORAGE EXTERNAL;
ALTER TABLE contracts       ALTER COLUMN file_data SET STORAGE EXTERNAL;

-- When the bytes are kept, they must be exactly the size recorded for the file
ALTER TABLE property_photos DROP CONSTRAINT IF EXISTS chk_photo_file_size;
ALTER TABLE property_photos ADD CONSTRAINT chk_photo_file_size CHECK (file_data IS NULL OR octet_length(file_data) = size_bytes);
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_contract_file_size;
ALTER TABLE contracts ADD CONSTRAINT chk_contract_file_size CHECK (file_data IS NULL OR octet_length(file_data) = size_bytes);

-- Photos: the stored bytes are file details too and can never change (contracts already allow no change at all,
-- trigger trg_contracts_immutable). Same function as in 011 with file_data added.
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
     OR NEW.uploaded_by <> OLD.uploaded_by OR NEW.uploaded_at <> OLD.uploaded_at
     OR NEW.file_data IS DISTINCT FROM OLD.file_data THEN
    RAISE EXCEPTION 'The file details of a photo cannot be changed.';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- pms_app already has SELECT, INSERT (and UPDATE on photos) on both tables; the new column is covered.
