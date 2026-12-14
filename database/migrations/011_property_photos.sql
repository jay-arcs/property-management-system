-- 011: property photo gallery (S8). Run as postgres with -v ON_ERROR_STOP=1 --single-transaction,
-- on property_mgmt and on property_mgmt_test.

CREATE TABLE IF NOT EXISTS property_photos (
    photo_id          BIGSERIAL PRIMARY KEY,
    property_id       BIGINT NOT NULL REFERENCES properties(property_id),
    stored_filename   VARCHAR(255) NOT NULL UNIQUE,      -- server-generated; file kept OUTSIDE the web root
    original_filename VARCHAR(255) NOT NULL,
    mime_type         VARCHAR(20) NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
    size_bytes        INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
    sha256            CHAR(64) NOT NULL,
    caption           VARCHAR(150),
    sort_order        INTEGER NOT NULL DEFAULT 0,
    is_cover          BOOLEAN NOT NULL DEFAULT FALSE,
    uploaded_by       BIGINT NOT NULL REFERENCES users(user_id),
    uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_at        TIMESTAMPTZ,                        -- photos are hidden, never deleted
    removed_by        BIGINT REFERENCES users(user_id),
    CONSTRAINT chk_photo_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
    CONSTRAINT chk_photo_cover_visible CHECK (NOT (is_cover AND removed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_one_cover_per_property ON property_photos (property_id) WHERE is_cover;
CREATE INDEX IF NOT EXISTS ix_property_photos_property ON property_photos (property_id) WHERE removed_at IS NULL;

-- No deletes; the file details never change; a removed photo stays removed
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

DROP TRIGGER IF EXISTS trg_protect_property_photos ON property_photos;
CREATE TRIGGER trg_protect_property_photos BEFORE UPDATE OR DELETE ON property_photos
    FOR EACH ROW EXECUTE FUNCTION protect_property_photos();

GRANT SELECT, INSERT, UPDATE ON property_photos TO pms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pms_app;
