-- 006_local_embeddings.sql — Switch from OpenAI (1536d) to local Transformers.js (384d)
-- Model: Xenova/all-MiniLM-L6-v2 (384 dimensions)
-- Since no embeddings have been generated yet, safe to drop and recreate.

ALTER TABLE capas DROP COLUMN IF EXISTS embedding;
ALTER TABLE capas ADD COLUMN embedding vector(384);
ALTER TABLE capas ADD COLUMN IF NOT EXISTS embedding_updated_at TIMESTAMPTZ;

-- Drop any existing IVFFlat index (will recreate after backfill)
DROP INDEX IF EXISTS idx_capas_embedding;
