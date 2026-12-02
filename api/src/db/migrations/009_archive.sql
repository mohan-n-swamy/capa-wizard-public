-- Add archive support to capas
ALTER TABLE capas ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE capas ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE capas ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id);

CREATE INDEX IF NOT EXISTS idx_capas_archived ON capas(archived);
