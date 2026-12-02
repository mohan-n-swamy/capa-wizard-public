-- 007_fishbone_5why_ai.sql — Fishbone validation + 5-Why AI generation columns
-- Idempotent: uses DO blocks to skip if columns/types already exist.

-- Fishbone: validation tracking enum
DO $$ BEGIN
  CREATE TYPE fishbone_validation_status AS ENUM ('PENDING', 'WORKED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Add fishbone validation columns to failure_points
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS validation_status fishbone_validation_status DEFAULT 'PENDING';
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS ai_question TEXT;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS user_response TEXT;

UPDATE failure_points SET validation_status = 'PENDING' WHERE validation_status IS NULL;

-- 5-Why: AI generation tracking enum
DO $$ BEGIN
  CREATE TYPE five_why_validation_status AS ENUM ('PENDING', 'CONFIRMED', 'EDITED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Add AI generation columns to five_why_chains
ALTER TABLE five_why_chains ADD COLUMN IF NOT EXISTS ai_generated BOOLEAN DEFAULT false;
ALTER TABLE five_why_chains ADD COLUMN IF NOT EXISTS validation_status five_why_validation_status DEFAULT 'PENDING';

-- Add AI generation columns to why_entries
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS ai_generated BOOLEAN DEFAULT false;
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS parent_entry_id UUID REFERENCES why_entries(id);
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS is_root_cause BOOLEAN DEFAULT false;
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS suggested_action TEXT;

-- Indexes (IF NOT EXISTS)
CREATE INDEX IF NOT EXISTS idx_why_entries_parent ON why_entries(parent_entry_id);
CREATE INDEX IF NOT EXISTS idx_why_chains_ai_generated ON five_why_chains(capa_id, ai_generated);
CREATE INDEX IF NOT EXISTS idx_failure_points_validation ON failure_points(category_id, validation_status);