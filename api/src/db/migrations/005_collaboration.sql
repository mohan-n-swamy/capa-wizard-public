-- 005_collaboration.sql: Multi-person collaboration — roles, collaborators, comments

-- Role hierarchy: VIEWER < COMMENTER < CONTRIBUTOR < REVIEWER < OWNER
CREATE TYPE collab_role AS ENUM ('VIEWER', 'COMMENTER', 'CONTRIBUTOR', 'REVIEWER', 'OWNER');

-- Collaborators on a CAPA (who has access and at what level)
CREATE TABLE IF NOT EXISTS capa_collaborators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID NOT NULL REFERENCES capas(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role collab_role NOT NULL DEFAULT 'VIEWER',
  assigned_phases INT[] DEFAULT '{}',   -- only for CONTRIBUTOR role: which phases they can edit
  invited_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(capa_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_collab_user ON capa_collaborators(user_id);
CREATE INDEX IF NOT EXISTS idx_collab_capa ON capa_collaborators(capa_id);

-- Phase-scoped comments with threading
CREATE TABLE IF NOT EXISTS capa_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID NOT NULL REFERENCES capas(id) ON DELETE CASCADE,
  phase INT NOT NULL CHECK (phase BETWEEN 1 AND 10),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  parent_id UUID REFERENCES capa_comments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_capa_phase ON capa_comments(capa_id, phase);

-- Store Google access tokens for People API calls (encrypted at rest via app-level)
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_access_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_token_expires_at TIMESTAMPTZ;

-- Auto-insert CAPA author as OWNER when a CAPA is created
-- (We do this in application code via a trigger function for existing CAPAs)
-- Backfill: make every existing CAPA author an OWNER collaborator
INSERT INTO capa_collaborators (capa_id, user_id, role)
SELECT id, author_id, 'OWNER'
FROM capas
WHERE author_id IS NOT NULL
ON CONFLICT (capa_id, user_id) DO NOTHING;
