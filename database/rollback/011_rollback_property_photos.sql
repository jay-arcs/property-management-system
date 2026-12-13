-- Undo 011. Stops if any photo was ever uploaded (rolling back would lose those records).
-- The image files in uploads/properties are not touched.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM property_photos) THEN
    RAISE EXCEPTION 'Property photos exist. Rolling back would lose them. Nothing was changed.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_protect_property_photos ON property_photos;
DROP FUNCTION IF EXISTS protect_property_photos();
DROP TABLE IF EXISTS property_photos;
