-- 004_embeddings.sql — pgvector embeddings, connection discovery, and job queue

-- Enable pgvector extension (requires superuser or CREATE privilege)
CREATE EXTENSION IF NOT EXISTS vector;

-- Add embedding column to capas (OpenAI text-embedding-3-small = 1536 dims)
ALTER TABLE capas ADD COLUMN IF NOT EXISTS embedding vector(1536);
ALTER TABLE capas ADD COLUMN IF NOT EXISTS embedding_updated_at TIMESTAMPTZ;

-- Connection discovery between CAPAs
CREATE TABLE IF NOT EXISTS capa_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_capa_id UUID NOT NULL REFERENCES capas(id) ON DELETE CASCADE,
  target_capa_id UUID NOT NULL REFERENCES capas(id) ON DELETE CASCADE,
  connection_type TEXT NOT NULL,  -- same_root_cause, same_department, similar_failure, related_product, escalation
  similarity_score NUMERIC(4,3) NOT NULL,
  explanation TEXT,
  discovered_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(source_capa_id, target_capa_id)
);

-- Embedding job queue (simple in-process queue, no Redis needed)
CREATE TABLE IF NOT EXISTS embedding_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID NOT NULL REFERENCES capas(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL,    -- auto, submit, backfill, manual
  status TEXT DEFAULT 'pending', -- pending, processing, completed, failed
  error TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- Indexes for connection lookups
CREATE INDEX IF NOT EXISTS idx_capa_connections_source ON capa_connections(source_capa_id);
CREATE INDEX IF NOT EXISTS idx_capa_connections_target ON capa_connections(target_capa_id);
CREATE INDEX IF NOT EXISTS idx_embedding_jobs_status ON embedding_jobs(status);
CREATE INDEX IF NOT EXISTS idx_embedding_jobs_pending ON embedding_jobs(status, created_at) WHERE status = 'pending';

-- NOTE: IVFFlat index on capas.embedding must be created AFTER embeddings exist.
-- Run this manually after the first batch of embeddings is generated:
--   CREATE INDEX idx_capas_embedding ON capas USING ivfflat (embedding vector_cosine_ops) WITH (lists = 10);
