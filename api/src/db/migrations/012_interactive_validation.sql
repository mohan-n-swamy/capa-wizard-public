-- 012_interactive_validation.sql
-- Interactive fishbone validation & 5-Why redesign

-- 1. New columns on failure_points
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS user_added BOOLEAN DEFAULT false;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS confirmation_context TEXT;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS confirmation_challenges JSONB DEFAULT '[]'::jsonb;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS dismissal_justification TEXT;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS dismissal_challenges JSONB DEFAULT '[]'::jsonb;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS dismissal_override BOOLEAN DEFAULT false;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS dismissal_override_reason TEXT;
ALTER TABLE failure_points ADD COLUMN IF NOT EXISTS flagged_for_review BOOLEAN DEFAULT false;

-- 2. New columns on why_entries
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS grammar_original TEXT;
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS override_reason TEXT;
ALTER TABLE why_entries ADD COLUMN IF NOT EXISTS action_status VARCHAR(20);

-- 3. Extend fishbone_validation_status enum
ALTER TYPE fishbone_validation_status ADD VALUE IF NOT EXISTS 'IN_CONVERSATION';
ALTER TYPE fishbone_validation_status ADD VALUE IF NOT EXISTS 'CONFIRMED';
ALTER TYPE fishbone_validation_status ADD VALUE IF NOT EXISTS 'RULED_OUT';
ALTER TYPE fishbone_validation_status ADD VALUE IF NOT EXISTS 'FLAGGED';

-- 4. Remove sequence constraint if it exists (allow unbounded chains)
ALTER TABLE why_entries DROP CONSTRAINT IF EXISTS why_entries_sequence_check;

-- 5. Backfill existing data
UPDATE failure_points SET validation_status = 'CONFIRMED' WHERE validation_status = 'FAILED';
UPDATE failure_points SET validation_status = 'RULED_OUT' WHERE validation_status = 'WORKED';

-- 6. Drop ai_generated columns
UPDATE five_why_chains SET ai_generated = NULL;
UPDATE why_entries SET ai_generated = NULL;
ALTER TABLE five_why_chains DROP COLUMN IF EXISTS ai_generated;
ALTER TABLE why_entries DROP COLUMN IF EXISTS ai_generated;
