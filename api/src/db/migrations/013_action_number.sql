-- Add action_number: a per-CAPA sequential number for easy reference
ALTER TABLE action_items ADD COLUMN IF NOT EXISTS action_number INTEGER;

-- Backfill: assign stable sequence numbers ordered by creation time within each CAPA
UPDATE action_items a
SET action_number = sub.rn
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY capa_id ORDER BY created_at) AS rn
  FROM action_items
) sub
WHERE a.id = sub.id AND a.action_number IS NULL;
