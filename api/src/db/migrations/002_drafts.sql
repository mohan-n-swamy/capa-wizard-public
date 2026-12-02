-- Migration 002: Draft tracking columns for auto-save & submit workflow
ALTER TABLE capas ADD COLUMN IF NOT EXISTS is_submitted BOOLEAN DEFAULT FALSE;
ALTER TABLE capas ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE capas ADD COLUMN IF NOT EXISTS last_edited_at TIMESTAMPTZ DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_capas_author_status ON capas(author_id, is_submitted);
