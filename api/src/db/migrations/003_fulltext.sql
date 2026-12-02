-- 003_fulltext.sql: Add full-text search support to capas table
-- PostgreSQL tsvector column with GIN index for fast text search

-- Add the search vector column
ALTER TABLE capas ADD COLUMN IF NOT EXISTS search_vector tsvector;

-- Create trigger function that builds the search vector from title + department + summary + capa_number
CREATE OR REPLACE FUNCTION capas_search_vector_update() RETURNS trigger AS $$
BEGIN
  NEW.search_vector := to_tsvector('english',
    coalesce(NEW.capa_number, '') || ' ' ||
    coalesce(NEW.title, '') || ' ' ||
    coalesce(NEW.department, '') || ' ' ||
    coalesce(NEW.summary, '')
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach trigger to capas table (drop first if exists for idempotency)
DROP TRIGGER IF EXISTS capas_search_update ON capas;
CREATE TRIGGER capas_search_update
  BEFORE INSERT OR UPDATE ON capas
  FOR EACH ROW EXECUTE FUNCTION capas_search_vector_update();

-- GIN index for fast full-text lookups
CREATE INDEX IF NOT EXISTS idx_capas_search ON capas USING GIN(search_vector);

-- Backfill existing rows
UPDATE capas SET search_vector = to_tsvector('english',
  coalesce(capa_number, '') || ' ' ||
  coalesce(title, '') || ' ' ||
  coalesce(department, '') || ' ' ||
  coalesce(summary, '')
);
