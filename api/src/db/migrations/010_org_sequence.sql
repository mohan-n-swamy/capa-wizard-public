-- Replace per-department/year sequences with a single org-wide sequence
-- Existing capas keep their numbers; only new ones use the org sequence

CREATE SEQUENCE IF NOT EXISTS capa_org_seq START 1;

-- Seed the sequence at the current max to avoid collisions with existing CAPAs
SELECT setval('capa_org_seq',
  GREATEST(1, (
    SELECT COALESCE(MAX(last_number), 0)
    FROM capa_sequences
  ))
);
