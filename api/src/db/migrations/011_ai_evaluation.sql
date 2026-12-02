-- 011_ai_evaluation.sql

-- Per-phase AI approval state
CREATE TABLE IF NOT EXISTS capa_phase_states (
  capa_id UUID NOT NULL REFERENCES capas(id) ON DELETE CASCADE,
  phase   TEXT NOT NULL,
  ai_approved   BOOLEAN NOT NULL DEFAULT false,
  approved_at   TIMESTAMPTZ,
  PRIMARY KEY (capa_id, phase)
);

-- Review mode per CAPA (GUIDED blocks advance; QUICK_FILL is advisory)
ALTER TABLE capas ADD COLUMN IF NOT EXISTS review_mode TEXT NOT NULL DEFAULT 'GUIDED';
